// Signing in, signing up and forgotten passwords, for our own page (app/signin).
// Amazon Cognito keeps the passwords and checks them; we pass them on and never
// store or log them. The token goes into a cookie and never to the page.
import { type NextRequest, NextResponse } from "next/server";
import { cognito, safePath } from "@/lib/auth";
import { openAccount, setSession } from "@/lib/session";

/** What the page should ask for next. */
type Next = "code" | "reset" | "new-password" | "authenticator";
type Reply = {
  AuthenticationResult?: { IdToken?: string; RefreshToken?: string };
  ChallengeName?: string;
  Session?: string;
  ChallengeParameters?: { USER_ID_FOR_SRP?: string };
  __type?: string;
  message?: string;
};

const PROBLEMS: Record<string, string> = {
  NotAuthorizedException: "That email and password don't match.",
  UserNotFoundException: "That email and password don't match.",
  UsernameExistsException: "There is already an account with this email. Sign in instead.",
  CodeMismatchException: "That code isn't right. Check the newest email from us.",
  ExpiredCodeException: "That code has expired. Ask for a new one.",
  InvalidPasswordException: "Use at least 12 characters, with a capital letter, a small letter, a number and a symbol.",
  LimitExceededException: "Too many tries. Please wait a few minutes.",
  TooManyRequestsException: "Too many tries. Please wait a few minutes.",
  TooManyFailedAttemptsException: "Too many tries. Please wait a few minutes.",
  CodeDeliveryFailureException: "We could not send an email to that address.",
};

const say = (error: string, status = 400) => NextResponse.json({ error }, { status });
const ask = (next: Next, more: object = {}) => NextResponse.json({ next, ...more });

export async function POST(request: NextRequest) {
  const c = cognito();
  if (!c) return say("Sign-in is not set up.", 503);
  // Another site must not sign a visitor in to someone else's account.
  const from = request.headers.get("origin");
  if ((from && from !== new URL(c.appUrl).origin) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return say("Please use the sign-in page.", 403);
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const text = (key: string, most = 256) => {
    const v = body?.[key];
    return typeof v === "string" && v.length <= most ? v : "";
  };
  const email = text("email").trim().toLowerCase();
  const password = text("password");
  // Pasted codes come with spaces, dashes or line breaks around them.
  const code = text("code").replace(/\D/g, "");
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return say("Enter your email address.");

  const pool = async (action: string, fields: object): Promise<Reply> => {
    const reply = await fetch(new URL("/", c.issuer), {
      method: "POST",
      headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${action}` },
      body: JSON.stringify({ ClientId: c.clientId, ...fields }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    const data = (await reply?.json().catch(() => null)) as Reply | null;
    return data && (reply?.ok || data.__type) ? data : { __type: "Unreachable" };
  };
  const kind = (r: Reply) => r.__type?.split("#").pop();
  const problem = (r: Reply) => {
    const k = kind(r) ?? "";
    if (!PROBLEMS[k]) console.error("SIGN_IN_PROBLEM", k);
    return say(PROBLEMS[k] ?? "That did not work. Please try again.", PROBLEMS[k] ? 400 : 502);
  };

  /** Signed in, or one more thing to ask. */
  const enter = async (r: Reply): Promise<NextResponse> => {
    if (r.__type) return problem(r);
    if (r.ChallengeName === "NEW_PASSWORD_REQUIRED") return ask("new-password", { session: r.Session });
    if (r.ChallengeName === "SOFTWARE_TOKEN_MFA") return ask("authenticator", { session: r.Session });
    const { IdToken, RefreshToken } = r.AuthenticationResult ?? {};
    if (!IdToken) return say("This account needs a way to sign in that we don't support yet.", 409);
    const account = await openAccount(IdToken, async () => {
      const again = await pool("InitiateAuth", { AuthFlow: "REFRESH_TOKEN_AUTH", AuthParameters: { REFRESH_TOKEN: RefreshToken } });
      return again.AuthenticationResult?.IdToken;
    });
    if ("error" in account) return say(account.error, account.status);
    // A new workspace is empty until an AWS account is connected.
    const res = NextResponse.json({ to: account.isNew ? "/connect" : safePath(text("to", 2000)) });
    setSession(res, c, account.token);
    return res;
  };
  const signIn = async () => {
    const r = await pool("InitiateAuth", { AuthFlow: "USER_PASSWORD_AUTH", AuthParameters: { USERNAME: email, PASSWORD: password } });
    if (kind(r) !== "UserNotConfirmedException") return enter(r);
    await pool("ResendConfirmationCode", { Username: email });
    return ask("code");
  };

  switch (body?.step) {
    case "sign-in":
      return password ? signIn() : say("Enter your password.");
    case "sign-up": {
      const r = await pool("SignUp", { Username: email, Password: password, UserAttributes: [{ Name: "email", Value: email }] });
      return r.__type ? problem(r) : ask("code");
    }
    case "code": {
      const r = await pool("ConfirmSignUp", { Username: email, ConfirmationCode: code });
      // Confirmed a moment ago, for example by a double click: just go on.
      if (r.__type && !(kind(r) === "NotAuthorizedException" && /CONFIRMED/.test(r.message ?? ""))) return problem(r);
      return password ? signIn() : NextResponse.json({ done: true });
    }
    case "send-again": {
      const r = await pool("ResendConfirmationCode", { Username: email });
      return r.__type ? problem(r) : ask("code");
    }
    case "forgot": {
      const r = await pool("ForgotPassword", { Username: email });
      // Says the same whether or not the account exists.
      return r.__type && kind(r) !== "UserNotFoundException" ? problem(r) : ask("reset");
    }
    case "reset": {
      const r = await pool("ConfirmForgotPassword", { Username: email, ConfirmationCode: code, Password: password });
      return r.__type ? problem(r) : signIn();
    }
    case "new-password":
      return enter(
        await pool("RespondToAuthChallenge", {
          ChallengeName: "NEW_PASSWORD_REQUIRED",
          Session: text("session", 4096),
          ChallengeResponses: { USERNAME: email, NEW_PASSWORD: password },
        }),
      );
    case "authenticator":
      return enter(
        await pool("RespondToAuthChallenge", {
          ChallengeName: "SOFTWARE_TOKEN_MFA",
          Session: text("session", 4096),
          ChallengeResponses: { USERNAME: email, SOFTWARE_TOKEN_MFA_CODE: code },
        }),
      );
    default:
      return say("bad request");
  }
}

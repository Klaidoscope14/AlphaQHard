import Link from "next/link";
import Frame from "@/components/site/Frame";

export default function NotFound() {
  return (
    <Frame>
      <section className="head head-dark lost">
        <p className="lost-number" aria-hidden>
          $4.04
        </p>
        <h1>This page is not on the bill</h1>
        <p className="lead">The address may be mistyped, or the page has moved.</p>
        <p className="actions">
          <Link className="pill pill-light" href="/">
            Go to the home page
          </Link>
          <a className="pill" href="/overview">
            Open the dashboard
          </a>
        </p>
      </section>
    </Frame>
  );
}

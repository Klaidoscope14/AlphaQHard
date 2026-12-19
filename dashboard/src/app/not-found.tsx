import Link from "next/link";
import Frame from "@/components/site/Frame";
import Stage from "@/components/site/Stage";

export default function NotFound() {
  return (
    <Frame>
      <Stage name="lost" tone="dark">
        <p className="lost-number" aria-hidden>
          $4.04
        </p>
        <h1>This page is not on the bill</h1>
        <p className="lead">Check the address, or start again from the home page.</p>
        <p className="actions">
          <Link className="pill pill-light" href="/">
            Home page
          </Link>
          <a className="pill" href="/overview">
            Open the dashboard
          </a>
        </p>
      </Stage>
    </Frame>
  );
}

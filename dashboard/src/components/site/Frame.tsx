import { STATUS_PAGE } from "@/lib/links";
import Motion from "./Motion";
import Nav from "./Nav";
import Stage from "./Stage";
import Turn from "./Turn";
import { Giant, Rise } from "./Type";
import World from "./world/Canvas";
import Link from "next/link";
import { archivo, plex } from "@/lib/fonts";
import "./site.css";

/** Fonts, navigation and footer around every public page. */
export default function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className={`site ${archivo.variable} ${plex.variable}`}>
      {/* Before the first paint, so nothing flashes. React looks after the rest (Motion.tsx). */}
      <script
        dangerouslySetInnerHTML={{
          __html: `matchMedia("(prefers-reduced-motion: reduce)").matches||document.documentElement.classList.add("motion");if(window.WebGL2RenderingContext){document.documentElement.classList.add("world-soon");setTimeout(()=>document.documentElement.classList.remove("world-soon"),4000)}`,
        }}
      />
      <Motion />
      <a className="skip" href="#content">
        Skip to content
      </a>
      <Nav />
      <World />
      <Turn />
      <main id="content">{children}</main>
      <footer className="foot">
        <div className="foot-links">
          <p>Keep AI agent costs under control.</p>
          <nav aria-label="Footer">
            <Link href="/product">Product</Link>
            <Link href="/how-it-works">How it works</Link>
            <Link href="/security">Security</Link>
          </nav>
          <nav aria-label="Start">
            <a href="/demo">Try the demo</a>
            <a href="/auth/signup">Create account</a>
            <a href="/auth/login">Sign in</a>
            <a href="https://github.com/Klaidoscope14/AlphaQHard">GitHub</a>
            {STATUS_PAGE && <a href={STATUS_PAGE}>Status</a>}
          </nav>
        </div>
        <p className="foot-name" aria-hidden>
          <Giant>Arthos</Giant>
        </p>
        <p className="label">Built for Winter Hacks, December 2026</p>
      </footer>
    </div>
  );
}

/** A row in a ruled list: a name on the left, what it means on the right. */
export function Rows({ items }: { items: (readonly [string, React.ReactNode])[] }) {
  return (
    <dl className="rows">
      {items.map(([name, text]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Closing({ title }: { title: string }) {
  return (
    <Stage name="closing" tone="signal">
      <h2>
        <Rise>{title}</Rise>
      </h2>
      <div className="closing-copy">
        <p>The demo is a made-up shop with sample data. Click on anything.</p>
        {/* Plain links: both are answered by the server, which sets cookies and redirects. */}
        <p className="actions">
          <a className="pill pill-dark" href="/demo">
            Try the demo
          </a>
          <a className="pill" href="/auth/signup">
            Create account
          </a>
        </p>
      </div>
    </Stage>
  );
}

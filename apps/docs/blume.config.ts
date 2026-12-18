import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");

// The sidebar follows the "Documentation index" section of README.md.
function sidebarFromReadme() {
  const readme = NodeFS.readFileSync(NodePath.join(DOCS_ROOT, "README.md"), "utf8");
  const groups: { label: string; items: string[] }[] = [];
  let inIndex = false;
  for (const rawLine of readme.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^##\s+Documentation index$/i.test(line)) {
      inIndex = true;
      continue;
    }
    if (!inIndex) continue;
    if (/^##\s/.test(line)) break;
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      groups.push({ label: heading[1], items: [] });
      continue;
    }
    const slug = /^-\s+\[[^\]]+\]\(\.\/([^)#]+)\.md/.exec(line)?.[1];
    if (slug) groups.at(-1)?.items.push(`/${slug}`);
  }
  return ["/", ...groups];
}

export default defineConfig({
  title: "Zharf Code Docs",
  description:
    "How to install, use, and run Zharf Code, the open-source control plane for coding agents.",
  logo: { image: "/logo.svg", text: "Code", href: "https://platform.zharf.ai/code" },
  github: { owner: "zharfai", repo: "zharf-code", dir: "apps/docs" },
  theme: { mode: "dark", toggle: false },
  content: { root: DOCS_ROOT },
  navigation: {
    sidebar: sidebarFromReadme(),
    actions: [{ href: "https://platform.zharf.ai/code", label: "Download" }],
    // The footer lists GitHub as a text link, like platform.zharf.ai/code.
    repo: false,
  },
  // Mirrors the platform.zharf.ai/code footer in apps/marketing/src/layouts/Layout.astro.
  footer: {
    copyright: `© ${new Date().getFullYear()} ZharfAI Inc · MIT licensed`,
    links: [
      { label: "GitHub", href: "https://github.com/zharfai/zharf-code" },
      { label: "Discord", href: "https://discord.gg/jn4EGJjrvv" },
      { label: "Download", href: "https://platform.zharf.ai/code" },
      {
        label: "iOS app",
        href: "https://platform.zharf.ai/code",
      },
      {
        label: "Android app",
        href: "https://platform.zharf.ai/code",
      },
      { label: "Terms", href: "https://zharf.ai/terms" },
      { label: "Privacy", href: "https://zharf.ai/privacy" },
      { label: "Security", href: "https://platform.zharf.ai/code/security-policy" },
    ],
  },
  ai: { openInChat: false },
  feedback: false,
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at platform.zharf.ai/code/docs.
  deployment: { site: "https://platform.zharf.ai/code", base: "/docs" },
});

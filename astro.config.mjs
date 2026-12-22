import sitemap from "@astrojs/sitemap";
import svelte from "@astrojs/svelte";
import tailwind from "@astrojs/tailwind";
import { pluginCollapsibleSections } from "@expressive-code/plugin-collapsible-sections";
import expressiveCode from "astro-expressive-code";
import icon from "astro-icon";
import { defineConfig } from "astro/config";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import rehypeComponents from "rehype-components"; /* Render the custom directive content */
import rehypeExternalLinks from "rehype-external-links";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import remarkDirective from "remark-directive"; /* Handle directives */
import { remarkGithubAdmonitions } from "./src/plugins/remark-github-admonitions.js";
import remarkMath from "remark-math";
import remarkSectionize from "remark-sectionize";
import { imageFallbackConfig, siteConfig } from "./src/config.ts";
import { expressiveCodeConfig } from "./src/config.ts";
import memoriaAssets from "./src/integrations/memoria-assets.ts";
import { pluginLanguageBadge } from "./src/plugins/expressive-code/language-badge.ts";
import { pluginCustomCopyButton } from "./src/plugins/expressive-code/custom-copy-button.js";
import { AdmonitionComponent } from "./src/plugins/rehype-component-admonition.mjs";
import { GithubCardComponent } from "./src/plugins/rehype-component-github-card.mjs";
import { UrlCardComponent } from "./src/plugins/rehype-component-url-card.mjs";
import rehypeImageFallback from "./src/plugins/rehype-image-fallback.mjs";
import rehypeImageCaption from "./src/plugins/rehype-image-caption.mjs";
import { parseDirectiveNode } from "./src/plugins/remark-directive-rehype.js";
import { remarkExcerpt } from "./src/plugins/remark-excerpt.js";
import { remarkPostReference } from "./src/plugins/remark-post-reference.mjs";
import { remarkReadingTime } from "./src/plugins/remark-reading-time.mjs";

// https://astro.build/config
export default defineConfig({
	site: "https://bigfox.me",
	base: "/",
	trailingSlash: "always",
	output: "static",
	// 开发服务器：端口固定 4321，host 让局域网/手机可访问。
	// 注意必须写在顶层 server —— Astro 5 不读 vite.server.host，写在里面不生效。
	server: {
		port: 4321,
		host: true,
	},
	redirects: {
		// 旧文改名为 -sycl-vs-vulkan-qwen38-27b，保留原 URL（三处同步：public/_redirects、edgeone.json）
		"/posts/ai/intel-ultra-x7-llm-vulkan-sycl-compare": {
			status: 301,
			destination: "/posts/ai/intel-ultra-x7-llm-sycl-vs-vulkan-qwen38-27b/",
		},
		"/long": {
			status: 302,
			destination: "https://iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii.iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii.in/",
		},
		"/t": {
			status: 302,
			destination: "https://i.2x.nz",
		},
		"/gal": {
			status: 302,
			destination: "https://i.2x.nz/posts/94",
		},
		"/donate": {
			status: 302,
			destination: "/sponsors",
		},
		"/tg": {
			status: 302,
			destination: "https://t.me/+_07DERp7k1ljYTc1",
		},
		"/s": {
			status: 302,
			destination: "https://2x.nz/_url",
		},
	},
	integrations: [
		memoriaAssets(),
		tailwind({
			nesting: true,
		}),
		icon({
			include: {
				"fa6-brands": ["github"],
				"fa6-solid": [
					"arrow-up-right-from-square",
					"box-archive",
					"clock-rotate-left",
					"face-sad-tear",
					"house",
				],
				"simple-icons": ["alipay", "wechat"],
				"material-symbols": [
					"article-outline",
					"bookmark-outline",
					"brightness-auto-rounded",
					"calendar-month-outline",
					"calendar-today-outline-rounded",
					"chevron-left-rounded",
					"chevron-right-rounded",
					"comment",
					"contact-mail-outline",
					"content-copy-outline-rounded",
					"dark-mode-rounded",
					"diversity-3",
					"edit-calendar-outline-rounded",
					"edit-outline",
						"explore-outline",
					"expand-more",
					"favorite",
					"favorite-outline",
					"folder-outline-rounded",
					"format-list-numbered",
					"help-outline",
					"home-outline-rounded",
					"keyboard-arrow-up-rounded",
					"menu-rounded",
					"mode-comment-outline",
					"more-horiz",
					"note-add",
					"notes-rounded",
					"open-in-new",
					"palette-outline",
					"person",
					"schedule-outline-rounded",
					"share",
					"star",
					"visibility-outline-rounded",
					"wb-sunny-rounded",
				],
			},
			iconDir: "public/icons",
		}),
		svelte(),
		sitemap(),
		expressiveCode({
			themes: [expressiveCodeConfig.theme, expressiveCodeConfig.theme],
			plugins: [
				pluginCollapsibleSections(),
				pluginLanguageBadge(),
				pluginCustomCopyButton(),
			],
			defaultProps: {
				wrap: true,
			},
			styleOverrides: {
				codeBackground: "var(--codeblock-bg)",
				borderRadius: "0.25rem",
				borderColor: "none",
				codeFontSize: "0.875rem",
				codeFontFamily:
					"'JetBrains Mono Variable', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
				codeLineHeight: "1.5rem",
				frames: {
					editorBackground: "var(--codeblock-bg)",
					terminalBackground: "var(--codeblock-bg)",
					terminalTitlebarBackground: "var(--codeblock-topbar-bg)",
					editorTabBarBackground: "var(--codeblock-topbar-bg)",
					editorActiveTabBackground: "none",
					editorActiveTabIndicatorBottomColor: "var(--primary)",
					editorActiveTabIndicatorTopColor: "none",
					editorTabBarBorderBottomColor: "var(--codeblock-topbar-bg)",
					terminalTitlebarBorderBottomColor: "none",
				},
				textMarkers: {
					delHue: 0,
					insHue: 180,
					markHue: 250,
				},
			},
			frames: {
				showCopyToClipboardButton: false,
			},
		}),
	],
	markdown: {
		remarkPlugins: [
			// 放在最前：先把 #post: 引用解析成真实链接并按需填入标题，
			// 后面的字数统计与摘要才能把它们算进去
			remarkPostReference,
			remarkMath,
			remarkReadingTime,
			remarkExcerpt,
			remarkGithubAdmonitions,
			remarkDirective,
			remarkSectionize,
			parseDirectiveNode,
		],
		rehypePlugins: [
			rehypeKatex,
			rehypeSlug,
			[rehypeImageFallback, imageFallbackConfig],
			rehypeImageCaption,
			[
				rehypeComponents,
				{
					components: {
						github: GithubCardComponent,
						url: UrlCardComponent,
						note: (x, y) => AdmonitionComponent(x, y, "note"),
						tip: (x, y) => AdmonitionComponent(x, y, "tip"),
						important: (x, y) => AdmonitionComponent(x, y, "important"),
						caution: (x, y) => AdmonitionComponent(x, y, "caution"),
						warning: (x, y) => AdmonitionComponent(x, y, "warning"),
					},
				},
			],
			[
				rehypeExternalLinks,
				{
					target: "_blank",
				},
			],
			[
				rehypeAutolinkHeadings,
				{
					behavior: "append",
					properties: {
						className: ["anchor"],
					},
					content: {
						type: "element",
						tagName: "span",
						properties: {
							className: ["anchor-icon"],
							"data-pagefind-ignore": true,
						},
						children: [
							{
								type: "text",
								value: "#",
							},
						],
					},
				},
			],
		],
	},
	vite: {
		assetsInclude: ["**/*.amr"],
		plugins: [
			{
				// astro dev 里没有 Worker：把访问统计接口代理到线上只读，
				// 这样本地侧栏也能显示真实数字（客户端在 dev 下只 GET、不计数）。
				// 必须用中间件直接挂到最前，vite.server.proxy 会被 Astro 的 dev 路由抢先 404。
				name: "dev-visit-api-proxy",
				apply: "serve",
				configureServer(server) {
					// 直接 unshift 到中间件栈最前，避免被 Astro 的 dev 路由处理抢先；
					// 路径带 .json 后缀，Astro 的 trailingSlash(always) 中间件才会放行。
					server.middlewares.stack.unshift({
						route: "",
						handle(req, res, next) {
							const pathname = req.url ? req.url.split("?")[0] : "";
							if (
								pathname !== "/api/visit.json" &&
								pathname !== "/api/views.json"
							) {
								return next();
							}
							fetch(`https://bigfox.me${req.url}`, { cache: "no-store" })
								.then(async (upstream) => {
									res.writeHead(upstream.status, {
										"content-type":
											upstream.headers.get("content-type") ||
											"application/json; charset=utf-8",
										"cache-control": "no-store",
									});
									res.end(Buffer.from(await upstream.arrayBuffer()));
								})
								.catch(() => {
									res.writeHead(502, {
										"content-type": "text/plain; charset=utf-8",
									});
									res.end("dev visit proxy error");
								});
						},
					});
				},
			},
			{
				name: "ignore-canvas-and-attachments",
				load(id) {
					if (id.endsWith(".canvas")) return "export default {}";
					// 忽略 get attachment 目录下无扩展名的附件文件，防止 Vite 当 JS 解析
					if (id.includes("get attachment")) {
						const fileName = id.split(/[\\/]/).pop();
						if (fileName && !fileName.includes(".")) return "export default {}";
					}
					// 忽略 content 目录下代码项目的 JS/TS 文件，防止 Rollup 尝试解析外部依赖
					if (id.includes("obsidian-home-console") && /\.(mjs|js|ts|cjs)$/.test(id)) {
						return "export default {}";
					}
				},
				// 忽略 get/、get attachment 或 get笔记 目录下 md 文件引用的本地图片，防止 Rollup 解析失败
				resolveId(source, importer) {
					if (importer && (importer.includes("content/get") || importer.includes("get笔记")) && (source.includes("get/") || source.includes("get attachment"))) {
						return { id: source, external: true };
					}
				},
			},
		],
		build: {
			rollupOptions: {
				onwarn(warning, warn) {
					// temporarily suppress this warning
					if (
						warning.message.includes("is dynamically imported by") &&
						warning.message.includes("but also statically imported by")
					) {
						return;
					}
					warn(warning);
				},
			},
		},
	},
});

/**
 * 访问计数 Worker
 *
 * 路由（其余请求全部交给静态资源）：
 *   站点统计
 *     GET  /api/visit.json  → { today, total }
 *     POST /api/visit.json  → 今日/累计各 +1（需 x-visit-counter 头，只接受同源）
 *   文章阅读量
 *     GET  /api/views.json?slugs=a,b,c → { views: { a: n, b: n, ... } }（最多 20 个）
 *     GET  /api/views.json?slug=a      → { views: { a: n } }
 *     POST /api/views.json?slug=a      → 该文章阅读量 +1 并返回 { slug, views }
 *   （兼容旧路径 /api/visit；路径带 .json 后缀是为了让 astro dev 的
 *     trailingSlash: "always" 中间件放行，本地才能代理到线上。）
 *
 * KV 结构（binding: VISITS）：
 *   total              → 累计访问人次
 *   day:YYYY-MM-DD     → 当日访问人次（北京时间切日，60 天后自动过期）
 *   post:<slug>        → 单篇文章累计阅读量
 *
 * 说明：KV 不支持原子自增，并发请求可能少计；客户端按「每浏览器每天一次」
 * 去重后写入量很低，个人站点可接受。
 */

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_KEY_TTL = 60 * 60 * 24 * 60; // 60 天
const SITE_PATHS = new Set(["/api/visit.json", "/api/visit"]);
const VIEWS_PATH = "/api/views.json";
const MAX_VIEW_SLUGS = 20;
// entry.id 形如 ai/intel-ultra-x7-qwen-image-comfy-ui（小写、可含点）
const SLUG_RE = /^[a-z0-9][a-z0-9\-_/.]{0,199}$/i;

function beijingDate(now = Date.now()) {
	return new Date(now + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

function json(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});
}

function toCount(value) {
	const n = Number.parseInt(value ?? "0", 10);
	return Number.isFinite(n) ? n : 0;
}

/** 只接受同源写请求，防止被跨站页面刷计数；自定义头进一步限制 */
function isAllowedWrite(request, url) {
	const origin = request.headers.get("origin");
	if (origin) {
		try {
			if (new URL(origin).host !== url.host) return false;
		} catch {
			return false;
		}
	}
	return request.headers.get("x-visit-counter") === "1";
}

async function readSiteCounts(env, day) {
	const [totalRaw, todayRaw] = await Promise.all([
		env.VISITS.get("total"),
		env.VISITS.get(`day:${day}`),
	]);
	return { total: toCount(totalRaw), today: toCount(todayRaw) };
}

async function handleSiteCounter(request, env, ctx, url) {
	if (request.method !== "GET" && request.method !== "POST") {
		return new Response("Method Not Allowed", {
			status: 405,
			headers: { allow: "GET, POST" },
		});
	}

	const day = beijingDate();
	if (request.method === "POST" && !isAllowedWrite(request, url)) {
		return json({ error: "forbidden" }, 403);
	}

	const counts = await readSiteCounts(env, day);
	if (request.method === "GET") {
		return json({ ...counts, date: day });
	}

	const next = { total: counts.total + 1, today: counts.today + 1 };
	ctx.waitUntil(
		Promise.all([
			env.VISITS.put("total", String(next.total)),
			env.VISITS.put(`day:${day}`, String(next.today), {
				expirationTtl: DAY_KEY_TTL,
			}),
		]),
	);
	return json({ ...next, date: day });
}

async function handlePostViews(request, env, ctx, url) {
	if (request.method !== "GET" && request.method !== "POST") {
		return new Response("Method Not Allowed", {
			status: 405,
			headers: { allow: "GET, POST" },
		});
	}

	if (request.method === "GET") {
		const requestSlugs =
			url.searchParams.get("slugs") ?? url.searchParams.get("slug") ?? "";
		const slugs = [
			...new Set(
				requestSlugs
					.split(",")
					.map((s) => s.trim())
					.filter((s) => SLUG_RE.test(s)),
			),
		].slice(0, MAX_VIEW_SLUGS);

		const views = {};
		await Promise.all(
			slugs.map(async (slug) => {
				views[slug] = toCount(await env.VISITS.get(`post:${slug}`));
			}),
		);
		return json({ views });
	}

	if (!isAllowedWrite(request, url)) {
		return json({ error: "forbidden" }, 403);
	}
	const slug = (url.searchParams.get("slug") ?? "").trim();
	if (!SLUG_RE.test(slug)) {
		return json({ error: "bad slug" }, 400);
	}

	const current = toCount(await env.VISITS.get(`post:${slug}`));
	const next = current + 1;
	ctx.waitUntil(env.VISITS.put(`post:${slug}`, String(next)));
	return json({ slug, views: next });
}

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);

		if (SITE_PATHS.has(url.pathname)) {
			return handleSiteCounter(request, env, ctx, url);
		}
		if (url.pathname === VIEWS_PATH) {
			return handlePostViews(request, env, ctx, url);
		}
		return env.ASSETS.fetch(request);
	},
};

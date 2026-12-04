/**
 * 访问计数器 Worker
 *
 * 路由（其余请求全部交给静态资源）：
 *   GET  /api/visit.json  → 读取计数，不增加
 *   POST /api/visit.json  → 计数 +1 后返回（需带 x-visit-counter 头，只接受同源）
 *   （兼容旧路径 /api/visit；路径带 .json 后缀是为了让 astro dev 的
 *     trailingSlash: "always" 中间件放行，本地才能代理到线上。）
 *
 * KV 结构（binding: VISITS）：
 *   total              → 累计访问人次
 *   day:YYYY-MM-DD     → 当日访问人次（北京时间切日，60 天后自动过期）
 *
 * 说明：KV 不支持原子自增，并发请求可能少计；客户端按「每浏览器每天一次」
 * 去重后写入量很低，个人站点可接受。
 */

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_KEY_TTL = 60 * 60 * 24 * 60; // 60 天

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

async function readCounts(env, day) {
	const [totalRaw, todayRaw] = await Promise.all([
		env.VISITS.get("total"),
		env.VISITS.get(`day:${day}`),
	]);
	return { total: toCount(totalRaw), today: toCount(todayRaw) };
}

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);

		if (url.pathname !== "/api/visit.json" && url.pathname !== "/api/visit") {
			return env.ASSETS.fetch(request);
		}

		if (request.method !== "GET" && request.method !== "POST") {
			return new Response("Method Not Allowed", {
				status: 405,
				headers: { allow: "GET, POST" },
			});
		}

		const day = beijingDate();

		if (request.method === "POST") {
			// 只接受同源请求，防止被跨站页面刷计数
			const origin = request.headers.get("origin");
			if (origin) {
				let originHost = "";
				try {
					originHost = new URL(origin).host;
				} catch {
					return json({ error: "forbidden" }, 403);
				}
				if (originHost !== url.host) {
					return json({ error: "forbidden" }, 403);
				}
			}
			// 自定义头无法由跨站表单携带，进一步限制
			if (request.headers.get("x-visit-counter") !== "1") {
				return json({ error: "forbidden" }, 403);
			}
		}

		const counts = await readCounts(env, day);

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
	},
};

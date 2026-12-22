/**
 * 把带 title 的 Markdown 图片 ![alt](src "图片描述") 渲染成
 * <figure><img ...><figcaption>图片描述</figcaption></figure>，
 * 描述会以居中样式显示在图片下方。
 *
 * 没有写 title 的图片保持原样，不影响现有文章。
 */
/** 这些行内元素里不能塞 <figure>，遇到就跳过（保留原生 img） */
const INLINE_TAGS = new Set([
	"a",
	"abbr",
	"b",
	"bdi",
	"bdo",
	"cite",
	"code",
	"data",
	"del",
	"dfn",
	"em",
	"i",
	"ins",
	"kbd",
	"mark",
	"q",
	"s",
	"samp",
	"small",
	"span",
	"strong",
	"sub",
	"sup",
	"time",
	"u",
	"var",
]);

function getCaption(node) {
	const title = node.properties?.title;
	return typeof title === "string" && title.trim() ? title.trim() : null;
}

function createFigure(img, caption) {
	const properties = { ...img.properties };
	// 描述已经显示在下方，去掉 title 以免鼠标悬停时再弹一个原生提示
	delete properties.title;

	return {
		type: "element",
		tagName: "figure",
		properties: { className: ["md-figure"] },
		children: [
			{ ...img, properties },
			{
				type: "element",
				tagName: "figcaption",
				properties: {},
				children: [{ type: "text", value: caption }],
			},
		],
	};
}

function isBlank(node) {
	return (
		(node.type === "text" && node.value.trim() === "") ||
		(node.type === "element" && node.tagName === "br")
	);
}

/**
 * 图片往往和文字同处一个 <p>（如 "截图：\n<img>"），而 <p> 里不能直接放 <figure>。
 * 这里按图片把段落拆成「段落 / figure / 段落」。
 */
function transformParagraph(p) {
	const hasCaptionedImg = p.children.some(
		(child) =>
			child.type === "element" &&
			child.tagName === "img" &&
			getCaption(child),
	);
	if (!hasCaptionedImg) {
		return [p];
	}

	const result = [];
	let buffer = [];

	const flush = () => {
		while (buffer.length > 0 && isBlank(buffer[0])) buffer.shift();
		while (buffer.length > 0 && isBlank(buffer[buffer.length - 1])) {
			buffer.pop();
		}
		if (buffer.length > 0) {
			result.push({
				type: "element",
				tagName: "p",
				properties: { ...p.properties },
				children: buffer,
			});
		}
		buffer = [];
	};

	for (const child of p.children) {
		if (child.type === "element" && child.tagName === "img") {
			const caption = getCaption(child);
			if (caption) {
				flush();
				result.push(createFigure(child, caption));
				continue;
			}
		}
		buffer.push(child);
	}
	flush();

	return result;
}

function transformChildren(parent) {
	if (!Array.isArray(parent.children)) return;

	const next = [];
	for (const child of parent.children) {
		if (child.type !== "element") {
			next.push(child);
			continue;
		}

		if (child.tagName === "img") {
			const caption = getCaption(child);
			if (
				caption &&
				parent.tagName !== "p" &&
				!INLINE_TAGS.has(parent.tagName)
			) {
				next.push(createFigure(child, caption));
			} else {
				next.push(child);
			}
			continue;
		}

		if (child.tagName === "p") {
			next.push(...transformParagraph(child));
			continue;
		}

		if (child.tagName !== "figure") {
			transformChildren(child);
		}
		next.push(child);
	}

	parent.children = next;
}

export default function rehypeImageCaption() {
	return (tree) => {
		transformChildren(tree);
	};
}

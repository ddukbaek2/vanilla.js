//==============================================================================
// 이어진 전각 부호의 너비 덤프. (크롬 캔버스 measureText 의 값을 러스트 vanilla-engine 의 글자 배치 시험이 읽는다)
// - 실행: node tools/textspacingcompare.mjs --write <파일> [--all] [--font <이름>=<글꼴 파일>]
//         파일은 러스트 저장소의 src/core/hankerning/chrome.txt 다. (puppeteer-core 가 NODE_PATH 에 있어야 한다)
// - 크롬은 이어진 전각 부호("）。", "」「", "、（" 같은)를 반 칸 줄인다. (CSS text-spacing-trim 의 normal, 글꼴의 halt 나 chws 기능)
//   웹 엔진은 크롬이 재므로 그대로이고, 러스트 데스크탑은 같은 규칙을 직접 셈한다. 이 도구는 그 정답을 만든다.
// - 줄마다: 글꼴 이름, 굵기, 크기, 글, 너비, 닿는 상자의 왼쪽, 오른쪽. (탭으로 나눔, 상자는 여는 부호가 왼쪽으로 옮겨 그려지는지 본다)
// - 글꼴은 맥에 든 것이다. 없는 글꼴은 크롬이 다른 글꼴로 바꾸니 시스템 글꼴 목록에 없으면 줄을 쓰지 않는다. --font 로 파일의 글꼴을 더 볼 수 있다.
// - --all 은 부호 짝을 모두 만든다. (저장소에 넣지 않고 고칠 때 한 번 돌려 본다)
//==============================================================================
import fs from "node:fs";
import { createRequire } from "node:module";
import { launchBrowser } from "../tests/chromepage.mjs";

// 맥의 글꼴과 크롬에 청할 굵기. (덤프에는 엔진이 청할 굵기 400 을 적는다. 크롬 159 는 굵기를 OS/2 표로 읽어 보통 얼굴 W3 가 300 이고, 엔진은 CoreText 굵기로 읽어 W3 가 400 이다)
const SYSTEM_FONT_LIST = [["Hiragino Sans", 300], ["Hiragino Mincho ProN", 400], ["PingFang SC", 400], ["PingFang TC", 400], ["Songti SC", 400], ["YuGothic", 400]];
const SIZE_LIST = [16];
const ALL_SIZE_LIST = [11, 16, 23.5, 40];

// 짝을 만드는 부호. (여는 것, 닫는 것, 점, 가운데, 좁은 괄호, 따옴표, 그 밖)
const PUNCTUATION_LIST = Array.from("（「『【〈［｛）」』】〉］｝。、，．：；・　()“”‘’！？ー〜");

// 저장소에 두는 글.
const TEXT_LIST = [
	"）。", "」「", "、（", "。」", "「「", "））", "」、", "・「", "」・", "）　（", "：「", "；）", "」：", "！」", "」！", "？）", "“「", "」”", "“‘", "’”", "（(", "）)", "({「",
	"室）。", "あ）。", "ア）。", "）。室", "）。あ", "（室", "室（", "。あ", "」ー", "）。ー",
	"故障：配電盤（エンジン室）。行って", "「（次）。」、『室』：「行」。", "他说：“你好（世界）。”然后走了。", "《三國》、〈水滸〉；【西遊】！", "「A」「B」、(C)「D」", "ABC（DEF）、GHI", "（가나「다」、라）。", "😀。」「😀", "漢字かなカナ、。",
];

//==============================================================================
// 명령 줄 읽기.
//==============================================================================
const argumentList = process.argv.slice(2);
const writeIndex = argumentList.indexOf("--write");
const outputPath = writeIndex >= 0 ? argumentList[writeIndex + 1] : undefined;
const isAll = argumentList.includes("--all");
const fileFontList = argumentList.flatMap((argument, index) => {
	if (argumentList[index - 1] !== "--font") {
		return [];
	}
	const separatorIndex = argument.indexOf("=");
	return [{ name: argument.slice(0, separatorIndex), base64: fs.readFileSync(argument.slice(separatorIndex + 1)).toString("base64") }];
});
if (outputPath === undefined) {
	console.log("쓰는 법: node tools/textspacingcompare.mjs --write <파일> [--all] [--font <이름>=<글꼴 파일>]");
	process.exit(1);
}

const textList = TEXT_LIST.slice();
if (isAll) {
	// 낱말은 빈칸에서 갈리니 앞 부호마다 뒤 부호 모두를 한 글에 잇는다.
	for (const first of PUNCTUATION_LIST) {
		for (const [prefix, suffix] of [["", ""], ["漢", ""], ["あ", "漢"]]) {
			textList.push(PUNCTUATION_LIST.map((second) => prefix + first + second + suffix).join(" "));
		}
	}
}

const puppeteer = createRequire(import.meta.url)("puppeteer-core");
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].find((chromePath) => chromePath && fs.existsSync(chromePath));
const browser = await launchBrowser(puppeteer, { executablePath: executablePath, headless: true });
try {
	const page = await browser.newPage();
	await page.goto("data:text/html,<meta charset=utf-8>");
	const lineList = await page.evaluate(async (systemFontList, fileFontList, sizeList, textList) => {
		const context = document.createElement("canvas").getContext("2d");
		const fontList = [];
		for (const [fontName, fontWeight] of systemFontList) {
			// 있는 글꼴만 센다. (없으면 두 기본 글꼴의 너비를 그대로 따른다)
			const probeText = "あ漢（Ag）";
			const isSame = ["serif", "monospace"].every((genericName) => {
				context.font = "50px " + genericName;
				const genericWidth = context.measureText(probeText).width;
				context.font = "50px \"" + fontName + "\", " + genericName;
				return context.measureText(probeText).width === genericWidth;
			});
			if (!isSame) {
				fontList.push([fontName, fontWeight]);
			}
		}
		for (const fileFont of fileFontList) {
			const fontFace = new FontFace(fileFont.name, Uint8Array.from(atob(fileFont.base64), (letter) => letter.charCodeAt(0)));
			document.fonts.add(await fontFace.load());
			fontList.push([fileFont.name, 400]);
		}
		const lineList = [];
		for (const [fontName, fontWeight] of fontList) {
			for (const size of sizeList) {
				context.font = fontWeight + " " + size + "px \"" + fontName + "\"";
				for (const text of textList) {
					const textMetrics = context.measureText(text);
					lineList.push([fontName, 400, size, text, textMetrics.width, textMetrics.actualBoundingBoxLeft, textMetrics.actualBoundingBoxRight].join("\t"));
				}
			}
		}
		return lineList;
	}, SYSTEM_FONT_LIST, fileFontList, isAll ? ALL_SIZE_LIST : SIZE_LIST, textList);
	fs.writeFileSync(outputPath, lineList.join("\n") + "\n");
	console.log("덤프를 썼다: " + outputPath + " (" + lineList.length + " 줄)");
}
finally {
	await browser.close();
}

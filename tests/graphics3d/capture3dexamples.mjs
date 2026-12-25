//==============================================================================
// 3D 예제 찍기 기준 그림 짓기와 견주기. (NODE_PATH=$(npm root -g) node tests/graphics3d/capture3dexamples.mjs <저장 폴더> [--compare <기준 폴더>] [예제,예제,...])
// - 구조를 바꾸는 일의 앞뒤로 3D 예제 화면이 바이트까지 같은지 본다. 바꾸기 전에 기준 폴더를 찍고, 바꾼 뒤 새 폴더를 찍으며 --compare 로 기준과 견준다.
// - 예제마다 헤드리스 크롬(창을 띄우지 않는다, 소리 끔)으로 두 번 찍어 <저장 폴더>/<예제>_<프레임>.png(첫 번)와 capture3d.json(프레임마다 두 번의 SHA-256, 두 번이 같은지)을 쓴다.
//   같은 폴더에 capture3d.json 이 이미 있으면 이번에 찍은 예제만 바꿔 합친다. (예제 몇만 다시 찍을 때)
//   두 번이 다른 프레임은 '흔들림' 이다. (그 예제가 실행마다 같지 않다, 견줄 때 실패로 치지 않고 기준의 두 그림 가운데 하나와 같은지만 알린다)
// - 엔진의 찍기 모드(?capture=<프레임>, 프레임마다 시간 1/60 초)로 찍는다. 엔진 없이 캔버스에 바로 그리는 툰 견주기 페이지(toonstyle, toonmaterial)는 다 그린 표시를 기다려 캔버스를 받는다.
//   프레임과 쿼리는 러스트 판 .github/scripts/captureexamples.cjs 와 chromecompare.cjs 의 값과 같다. oldface 는 자기 루프의 같은 찍기 쿼리를 쓴다.
//   ancientmountain, neonhorizon 은 찍기 모드가 없는 자기 루프(실제 시각)라 실행마다 같은 그림을 못 받아 넣지 않는다. (러스트 판은 엔진 찍기 모드로 찍는다)
// - build/vanilla.js 를 읽는 예제(toonshading)가 있어 찍기 앞에 node tools/bundle.cjs 로 묶음을 다시 짓는다. (build/ 는 커밋하지 않는다)
// - 견줄 때 두 번 다 같은 기준 프레임이 새 그림과 다르면 끝 코드 1.
//==============================================================================
import childProcess from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const System = globalThis;
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
// 예제마다 찍을 프레임과 쿼리. (readyFlag 가 있으면 찍기 모드 없이 다 그린 표시를 기다린다)
const EXAMPLE_LIST = [
	{ name: "toonstyle", frames: [30], query: "", readyFlag: "toonStyleReady" },
	{ name: "toonmaterial", frames: [30], query: "?frame=60", readyFlag: "toonMaterialReady" },
	{ name: "toonfx", frames: [60], query: "" },
	{ name: "toonpost", frames: [60], query: "" },
	{ name: "toonshowcase", frames: [60], query: "" },
	{ name: "toonview", frames: [60], query: "" },
	{ name: "scene3d", frames: [60, 400], query: "" },
	{ name: "toonshading", frames: [300], query: "" },
	{ name: "modelviewer", frames: [60, 180], query: "" },
	{ name: "oldface", frames: [61], query: "" },
];
const RUN_COUNT = 2;
const WIDTH = 1280;
const HEIGHT = 720;
const CAPTURE_TIMEOUT_MILLISECONDS = 300000;
const contentTypeTable = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2", ".glb": "model/gltf-binary", ".fbx": "application/octet-stream", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav" };

const argumentList = process.argv.slice(2);
const compareIndex = argumentList.indexOf("--compare");
const baselinePath = compareIndex >= 0 ? path.resolve(argumentList[compareIndex + 1]) : null;
const positionalList = argumentList.filter((argument, index) => !argument.startsWith("--") && (compareIndex < 0 || index !== compareIndex + 1));
if (positionalList.length < 1) {
	console.log("쓰는 법: node tests/graphics3d/capture3dexamples.mjs <저장 폴더> [--compare <기준 폴더>] [예제,예제,...]");
	process.exit(1);
}
const outputPath = path.resolve(positionalList[0]);
const nameFilterList = positionalList.length > 1 ? positionalList[1].split(",") : null;
const exampleList = EXAMPLE_LIST.filter((example) => nameFilterList === null || nameFilterList.includes(example.name));
fs.mkdirSync(outputPath, { recursive: true });

// 묶음 다시 짓기. (build/vanilla.js 를 읽는 예제가 지금 소스를 쓰게)
const bundleResult = childProcess.spawnSync(process.execPath, [path.join(repositoryPath, "tools/bundle.cjs")], { cwd: repositoryPath, encoding: "utf8" });
if (bundleResult.status !== 0) {
	console.log("묶음 짓기 실패: " + bundleResult.stderr);
	process.exit(1);
}

//==============================================================================
// 저장소를 내주는 서버.
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
if (executablePath === undefined) {
	console.log("크롬을 찾지 못함 (CHROME_PATH)");
	process.exit(1);
}
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });

//==============================================================================
// 예제 하나를 한 번 찍기. (프레임 번호 글 → PNG 바이트)
//==============================================================================
async function captureExample(example) {
	const page = await browser.newPage();
	await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });
	const errorList = [];
	page.on("pageerror", (error) => errorList.push(error.message));
	await page.evaluateOnNewDocument(() => {
		globalThis.captureDataUrlTable = {};
		const originalClick = HTMLAnchorElement.prototype.click;
		HTMLAnchorElement.prototype.click = function () {
			if (this.download && this.href.startsWith("data:image/png")) {
				globalThis.captureDataUrlTable[this.download] = this.href;
				return;
			}
			originalClick.call(this);
		};
	});
	const pngTable = {};
	try {
		if (example.readyFlag !== undefined) {
			await gotoPage(page, "http://127.0.0.1:" + port + "/examples/" + example.name + "/index.html" + example.query);
			await page.waitForFunction((readyFlag) => globalThis[readyFlag] === true, { timeout: CAPTURE_TIMEOUT_MILLISECONDS, polling: 100 }, example.readyFlag);
			const dataUrl = await page.evaluate(() => document.getElementById("mainCanvas").toDataURL("image/png"));
			pngTable[String(example.frames[0])] = System.Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
		}
		else {
			const captureQuery = (example.query !== "" ? example.query + "&" : "?") + "capture=" + example.frames.join(",") + "&captureName={frame}";
			await gotoPage(page, "http://127.0.0.1:" + port + "/examples/" + example.name + "/index.html" + captureQuery);
			await page.waitForFunction((frameCount) => globalThis.Object.keys(globalThis.captureDataUrlTable).length >= frameCount, { timeout: CAPTURE_TIMEOUT_MILLISECONDS, polling: 100 }, example.frames.length);
			const captureDataUrlTable = await page.evaluate(() => globalThis.captureDataUrlTable);
			for (const frameNumber of example.frames) {
				const dataUrl = captureDataUrlTable[String(frameNumber)];
				pngTable[String(frameNumber)] = System.Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
			}
		}
	}
	finally {
		await page.close();
	}
	if (errorList.length > 0) {
		throw new Error(example.name + " 페이지 오류: " + errorList.join(" | "));
	}
	return pngTable;
}

const resultTable = {};
let hasFailure = false;
try {
	for (const example of exampleList) {
		const runList = [];
		for (let runIndex = 0; runIndex < RUN_COUNT; ++runIndex) {
			runList.push(await captureExample(example));
		}
		const frameTable = {};
		for (const frameNumber of example.frames) {
			const frameText = String(frameNumber);
			const hashList = runList.map((pngTable) => crypto.createHash("sha256").update(pngTable[frameText]).digest("hex"));
			fs.writeFileSync(path.join(outputPath, example.name + "_" + frameText + ".png"), runList[0][frameText]);
			frameTable[frameText] = { hashList, isStable: new System.Set(hashList).size === 1 };
		}
		resultTable[example.name] = frameTable;
		console.log(example.name + ": " + example.frames.map((frameNumber) => frameNumber + (frameTable[String(frameNumber)].isStable ? " 같음" : " 흔들림")).join(", "));
	}
}
catch (error) {
	hasFailure = true;
	console.log("찍기 실패: " + error.message);
}
finally {
	await browser.close();
	server.close();
}
const capturePath = path.join(outputPath, "capture3d.json");
const savedExampleTable = fs.existsSync(capturePath) ? JSON.parse(fs.readFileSync(capturePath, "utf8")).examples : {};
fs.writeFileSync(capturePath, JSON.stringify({ engine: "vanilla.js", width: WIDTH, height: HEIGHT, examples: System.Object.assign(savedExampleTable, resultTable) }, null, "\t") + "\n");

// 기준과 견주기.
if (baselinePath !== null && !hasFailure) {
	const baselineTable = JSON.parse(fs.readFileSync(path.join(baselinePath, "capture3d.json"), "utf8")).examples;
	for (const [exampleName, frameTable] of System.Object.entries(resultTable)) {
		for (const [frameText, frame] of System.Object.entries(frameTable)) {
			const baselineFrame = baselineTable[exampleName] !== undefined ? baselineTable[exampleName][frameText] : undefined;
			if (baselineFrame === undefined) {
				console.log("견줌 " + exampleName + " " + frameText + ": 기준에 없음");
				continue;
			}
			const isSame = frame.hashList.some((hash) => baselineFrame.hashList.includes(hash));
			if (baselineFrame.isStable && frame.isStable) {
				console.log("견줌 " + exampleName + " " + frameText + ": " + (frame.hashList[0] === baselineFrame.hashList[0] ? "같음" : "다름"));
				hasFailure = hasFailure || frame.hashList[0] !== baselineFrame.hashList[0];
			}
			else {
				console.log("견줌 " + exampleName + " " + frameText + ": 흔들림 (기준 그림 가운데 같은 것 " + (isSame ? "있음" : "없음") + ")");
			}
		}
	}
}
process.exit(hasFailure ? 1 : 0);

//==============================================================================
// 툰 밝기 바닥과 마스크 텍스처의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonsurfacechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 UV 가 있는 구를 화면 세 칸에 하나씩 그린다. (하이라이트, 림, 매트캡을 켬)
// - minimumBrightness 0 은 주지 않은 그리기와 화소가 같다. 0.6 이면 그늘 쪽만 밝아지고 밝은 면은 그대로다. (어두워지는 화소 없음)
// - 마스크 텍스처의 R = 0 은 specularScale 0, G = 0 은 rimScale 0, B = 0 은 matcapStrength 0 과 화소가 같다. 모두 255 면 마스크를 주지 않은 그리기와 같다.
// - 줄무늬 마스크는 텍셀마다 하이라이트를 막아 마스크 없음과도, 하이라이트 없음과도 다르다.
// - 마스크를 주지 않은 그리기는 기능 비트로 샘플러와 셈이 프로그램에서 빠진다. (같은 프레임에 섞어 그려도 화소 그대로, GL 오류 없음)
//   견주기는 페이지 안에서 하고 칸마다 다른 화소 수만 넘긴다.
//   SCREEN_DUMP_PATH 를 주면 아무 꼴도 주지 않은 그림을 .rgba 로 남긴다. (판끼리 화면 견주기, TOON_SURFACE_REPOSITORY_PATH 로 다른 저장소를 내줌)
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = process.env.TOON_SURFACE_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>toon surface</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas></body>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new System.Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async (isDumped) => {
		const { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } = await import("/import.js");
		const width = 480;
		const height = 200;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		renderer.setSpecular(0.6, 64, 0, [1, 1, 1]);
		renderer.setRimLight([0.5, 0.55, 0.7], 3, 0.2, 0);
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(0.62, 32, 16), Matrix4.createIdentity(), "#c8b8a0", { hasOutline: false });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		const createMask = (red, green, blue) => {
			return renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([red, green, blue, 0]) }, { isMipmapped: false, isColorData: false });
		};
		const whiteMask = createMask(255, 255, 255);
		const redZeroMask = createMask(0, 255, 255);
		const greenZeroMask = createMask(255, 0, 255);
		const blueZeroMask = createMask(255, 255, 0);
		// 줄무늬 마스크: 가로 두 줄마다 하이라이트를 막는다.
		const stripeData = new Uint8Array(4 * 4 * 4);
		for (let index = 0; index < 16; index++) {
			stripeData.set([Math.floor(index / 4) % 2 === 0 ? 255 : 0, 255, 255, 0], index * 4);
		}
		const stripeMask = renderer.createTexture({ width: 4, height: 4, data: stripeData }, { isMipmapped: false, isRepeated: true, isFiltered: false, isColorData: false });
		const matcapTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([60, 60, 70, 255, 255, 255, 255, 255, 60, 60, 70, 255, 160, 160, 180, 255]) }, { isMipmapped: false, isRepeated: false });
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0.8, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.6, width / height, 0.1, 50);
		const readFrame = (optionsList) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.2, 0.25, 0.3, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			optionsList.forEach((options, index) => {
				renderer.drawMesh(sphereMesh, Matrix4.createTranslation(-1.6 + 1.6 * index, 0, 0), options);
			});
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 칸마다 다른 화소 수. (칸 0, 1, 2 는 x 0 ~ 179, 180 ~ 299, 300 ~ 479, 원근으로 옆 칸 구의 가장자리가 160 을 넘으니 구 사이의 가운데에서 가른다)
		const readColumn = (pixelX) => {
			return pixelX < 180 ? 0 : (pixelX < 300 ? 1 : 2);
		};
		const countDifferences = (first, second) => {
			const differentCounts = [0, 0, 0];
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < width; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
						differentCounts[readColumn(pixelX)]++;
					}
				}
			}
			return differentCounts;
		};
		// 칸 0 의 구 화소를 밝기 차례로 놓고 밝은 다섯째와 어두운 다섯째가 바뀐 수, 어두워진 화소 수. (하이라이트와 림을 끈 그림으로, 밝기가 확산 몫만이다)
		const readBrightnessChange = (plain, raised) => {
			const background = [plain[0], plain[1], plain[2]];
			const sphereList = [];
			let darkenedCount = 0;
			let changedCount = 0;
			for (let pixelY = 0; pixelY < height; pixelY++) {
				for (let pixelX = 0; pixelX < 180; pixelX++) {
					const index = (pixelY * width + pixelX) * 4;
					if (plain[index] === background[0] && plain[index + 1] === background[1] && plain[index + 2] === background[2]) {
						continue;
					}
					const isChanged = plain[index] !== raised[index] || plain[index + 1] !== raised[index + 1] || plain[index + 2] !== raised[index + 2];
					changedCount += isChanged ? 1 : 0;
					if (raised[index] < plain[index] || raised[index + 1] < plain[index + 1] || raised[index + 2] < plain[index + 2]) {
						darkenedCount++;
					}
					sphereList.push({ brightness: plain[index] + plain[index + 1] + plain[index + 2], isChanged: isChanged });
				}
			}
			sphereList.sort((first, second) => first.brightness - second.brightness);
			const fifth = Math.floor(sphereList.length / 5);
			const darkChanged = sphereList.slice(0, fifth).filter((entry) => entry.isChanged).length;
			const brightChanged = sphereList.slice(sphereList.length - fifth).filter((entry) => entry.isChanged).length;
			return { sphereCount: sphereList.length, fifth: fifth, darkChanged: darkChanged, brightChanged: brightChanged, changedCount: changedCount, darkenedCount: darkenedCount };
		};
		const matcapOptions = { matcapTexture: matcapTexture, matcapStrength: 0.6 };
		const withMatcap = (options) => {
			return Object.assign({}, matcapOptions, options);
		};
		const frames = {};
		frames.plain = readFrame([{}, {}, {}]);
		frames.minimumZero = readFrame([{ minimumBrightness: 0 }, {}, {}]);
		frames.minimumRaised = readFrame([{ minimumBrightness: 0.6 }, {}, {}]);
		frames.diffusePlain = readFrame([{ specularScale: 0, rimScale: 0 }, {}, {}]);
		frames.diffuseRaised = readFrame([{ specularScale: 0, rimScale: 0, minimumBrightness: 0.6 }, {}, {}]);
		frames.maskBase = readFrame([withMatcap({}), withMatcap({}), withMatcap({})]);
		frames.maskReference = readFrame([withMatcap({ specularScale: 0 }), withMatcap({ rimScale: 0 }), withMatcap({ matcapStrength: 0 })]);
		frames.maskZero = readFrame([withMatcap({ maskTexture: redZeroMask }), withMatcap({ maskTexture: greenZeroMask }), withMatcap({ maskTexture: blueZeroMask })]);
		frames.maskFull = readFrame([withMatcap({ maskTexture: whiteMask }), withMatcap({ maskTexture: whiteMask }), withMatcap({})]);
		frames.maskMixed = readFrame([withMatcap({ maskTexture: redZeroMask }), withMatcap({}), {}]);
		frames.maskStripe = readFrame([withMatcap({ maskTexture: stripeMask, uvTransform: [0, 0, 8, 8] }), withMatcap({}), {}]);
		const error = webGL2RenderingContext.getError();
		return {
			error: error,
			plainDump: isDumped ? Array.from(frames.plain) : null,
			minimumZero: countDifferences(frames.plain, frames.minimumZero),
			minimumRaised: countDifferences(frames.plain, frames.minimumRaised),
			brightnessChange: readBrightnessChange(frames.diffusePlain, frames.diffuseRaised),
			maskVisible: countDifferences(frames.maskBase, frames.maskReference),
			maskZero: countDifferences(frames.maskReference, frames.maskZero),
			maskFull: countDifferences(frames.maskBase, frames.maskFull),
			mixedMasked: countDifferences(frames.maskReference, frames.maskMixed),
			mixedBase: countDifferences(frames.maskBase, frames.maskMixed),
			mixedPlain: countDifferences(frames.plain, frames.maskMixed),
			stripeBase: countDifferences(frames.maskBase, frames.maskStripe),
			stripeReference: countDifferences(frames.maskReference, frames.maskStripe),
		};
	}, process.env.SCREEN_DUMP_PATH !== undefined);
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

if (process.env.SCREEN_DUMP_PATH) {
	fs.writeFileSync(process.env.SCREEN_DUMP_PATH + "_plain.rgba", Buffer.from(result.plainDump));
}
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
console.log("  minimumBrightness 0: 칸마다 다른 화소 " + result.minimumZero.join(", "));
check(result.minimumZero.every((count) => count === 0), "minimumBrightness 0 은 주지 않은 그리기와 화소가 같음");
const change = result.brightnessChange;
console.log("  minimumBrightness 0.6: 칸마다 다른 화소 " + result.minimumRaised.join(", ") + ", 구 화소 " + change.sphereCount + " 가운데 바뀐 것 " + change.changedCount + ", 어두운 다섯째 " + change.fifth + " 가운데 " + change.darkChanged + ", 밝은 다섯째 가운데 " + change.brightChanged + ", 어두워진 것 " + change.darkenedCount);
check(result.minimumRaised[1] === 0 && result.minimumRaised[2] === 0, "밝기 바닥을 주지 않은 칸은 화소가 같음");
check(change.sphereCount > 2000, "구가 그려짐 (" + change.sphereCount + ")");
check(change.changedCount > 300, "밝기 바닥 0.6 은 그늘 쪽을 밝힘 (" + change.changedCount + ")");
check(change.darkChanged === change.changedCount, "바뀐 화소는 모두 어두운 다섯째 안 (" + change.darkChanged + " / " + change.changedCount + ")");
check(change.brightChanged === 0, "밝기 바닥 0.6 은 밝은 면(밝은 다섯째)을 그대로 둠 (" + change.brightChanged + ")");
check(change.darkenedCount === 0, "밝기 바닥은 어떤 화소도 어둡게 하지 않음 (" + change.darkenedCount + ")");
console.log("  하이라이트, 림, 매트캡을 끈 칸이 켠 칸과 다른 화소 " + result.maskVisible.join(", "));
check(result.maskVisible.every((count) => count > 100), "시험 장면에 하이라이트, 림, 매트캡이 보임 (" + result.maskVisible.join(", ") + ")");
console.log("  마스크 R, G, B = 0 과 specularScale, rimScale, matcapStrength 0: 칸마다 다른 화소 " + result.maskZero.join(", "));
check(result.maskZero[0] === 0, "마스크 R = 0 은 하이라이트를 없앰 (specularScale 0 과 화소 같음)");
check(result.maskZero[1] === 0, "마스크 G = 0 은 림을 없앰 (rimScale 0 과 화소 같음)");
check(result.maskZero[2] === 0, "마스크 B = 0 은 매트캡을 없앰 (matcapStrength 0 과 화소 같음)");
console.log("  마스크 255 와 마스크 없음: 칸마다 다른 화소 " + result.maskFull.join(", "));
check(result.maskFull.every((count) => count === 0), "마스크가 모두 255 면 마스크를 주지 않은 그리기와 화소가 같음");
console.log("  섞어 그린 프레임: 마스크 칸 대 하이라이트 없음 " + result.mixedMasked[0] + ", 마스크 없는 칸 대 그대로 " + result.mixedBase[1] + ", 꼴 없는 칸 대 그대로 " + result.mixedPlain[2]);
check(result.mixedMasked[0] === 0, "같은 프레임에서도 마스크 칸은 하이라이트 없음과 같음");
check(result.mixedBase[1] === 0, "같은 프레임의 마스크를 주지 않은 그리기는 화소 그대로");
check(result.mixedPlain[2] === 0, "같은 프레임의 꼴 없는 그리기는 화소 그대로");
console.log("  줄무늬 마스크: 마스크 없음과 다른 화소 " + result.stripeBase[0] + ", 하이라이트 없음과 다른 화소 " + result.stripeReference[0]);
check(result.stripeBase[0] > 20 && result.stripeReference[0] > 20, "줄무늬 마스크는 텍셀마다 하이라이트를 막음 (" + result.stripeBase[0] + ", " + result.stripeReference[0] + ")");
console.log("툰 밝기 바닥과 마스크 텍스처 크롬 시험 통과 (" + checkCount + " 검사)");

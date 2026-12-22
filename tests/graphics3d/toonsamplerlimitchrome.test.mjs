//==============================================================================
// 툰 몸 조각 셰이더 샘플러 한도의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonsamplerlimitchrome.test.mjs)
// - 머티리얼 텍스처(유니폼 조각의 sampler)와 그 그리기가 켠 내장 샘플러를 더해 TOON_MAXIMUM_SOLID_SAMPLERS(16)를 넘는 그리기는
//   기기와 상관없이 짓지 않고 건너뛰며(그림자, 바깥선, 몸 모두) 엔진 오류 길(shaderBuildFailed)로 무엇이 몇 개인지 한 번 알린다.
// - 넘지 않는 그리기는 그대로 그린다. 모든 갈래를 켠 몸이 한도를 넘는 머티리얼도 그리기가 켠 갈래가 적으면 그 갈래만 지은 몸으로 그린다.
// - 모서리 어둠 샘플러를 더해야 넘는 그리기는 모서리 어둠 없이 그리고 알린다. prepareMaterial 은 모든 갈래를 켠 몸이 넘으면 false 와 콘솔 경고이고, 그리기는 되므로 오류 길로는 알리지 않는다.
// - 컨트롤 텍스처(controlTexture, 머리카락 이동을 켠 그리기)도 내장 샘플러로 센다. 옛 꼴 hairShiftTexture 로 그린 넘는 그리기도 같은 셈으로 건너뛴다.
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
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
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
		response.end("<!doctype html><title>samplerlimit</title><style>html,body{margin:0;width:100%;height:100%}canvas{display:block;width:100%;height:100%}</style><body><canvas id=\"gameCanvas\"></canvas></body>");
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
	await page.setViewport({ width: 320, height: 200, deviceScaleFactor: 1 });
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { Engine, EngineConfiguration, Scene, Vector2, ToonRenderer, ToonMaterial, ToonLightSet, MeshBuilder, createSphereGeometry, Matrix4, Vector3, TOON_MAXIMUM_SOLID_SAMPLERS, readToonSolidSamplerCount } = await import("/import.js");
		const sleepFrames = (frameCount) => new Promise((resolve) => {
			let remaining = frameCount;
			const step = () => {
				if (--remaining <= 0) {
					resolve();
				}
				else {
					requestAnimationFrame(step);
				}
			};
			requestAnimationFrame(step);
		});
		// 엔진 오류 길로 알림을 받는다. (그리기는 따로 지은 캔버스에)
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.canvasId = "gameCanvas";
		engineConfiguration.referenceResolutionSize = Vector2.create(320, 200);
		engineConfiguration.defaultFontUrl = "";
		engineConfiguration.useDevTools = false;
		const engine = new Engine(engineConfiguration);
		engine.run(new Scene());
		await sleepFrames(3);
		const errorList = [];
		engine.addGraphicErrorListener((graphicError) => errorList.push({ kind: graphicError.kind, name: graphicError.name, message: graphicError.error instanceof Error ? graphicError.error.message : "" }));

		const width = 192;
		const height = 96;
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false);
		const builder = new MeshBuilder();
		builder.addPart(createSphereGeometry(0.45, 20, 14), Matrix4.createIdentity(), "#e8d8c8");
		const mesh = renderer.createMesh(builder.readArrays());
		const makeTexture = (seed, isColorData) => {
			const data = new Uint8Array(4 * 4 * 4);
			for (let index = 0; index < data.length; ++index) {
				data[index] = (index * 53 + seed * 97) & 255;
			}
			return renderer.createTexture({ width: 4, height: 4, data: data }, { isColorData: isColorData, isRepeated: true });
		};
		const createLayerMaterial = (name, textureCount) => {
			const nameList = Array.from({ length: textureCount }, (value, index) => "layerTexture" + index);
			const material = new ToonMaterial({
				name: name,
				uniformChunk: nameList.map((textureName) => "uniform sampler2D " + textureName + ";\n").join(""),
				surfaceChunk: "void applySurface(inout ToonSurface surface) { vec3 sum = vec3(0.0); " + nameList.map((textureName) => "sum += texture(" + textureName + ", surface.uv).rgb;").join(" ") + " surface.baseColor *= 0.5 + sum * " + (0.5 / textureCount).toFixed(4) + "; }",
			});
			const textures = {};
			for (const textureName of nameList) {
				textures[textureName] = makeTexture(textureName.length + Object.keys(textures).length, true);
			}
			return { material: material, textures: textures };
		};
		const wide = createLayerMaterial("wideProbe", 8);
		const narrow = createLayerMaterial("narrowProbe", 3);
		const rampData = new Uint8Array(8 * 4);
		for (let index = 0; index < 8; ++index) {
			rampData.set([index * 32, index * 28 + 30, 255 - index * 20, 255], index * 4);
		}
		const rampLightSet = new ToonLightSet();
		rampLightSet.setRampTexture(renderer.createTexture({ width: 8, height: 1, data: rampData }, { isColorData: true }));
		// 점광 그림자 샘플러(localShadowTexture)는 점광이 있는 빛 묶음의 몸만 쓴다. (점광 고리 갈래)
		rampLightSet.setPointLights([{ position: [0, 1.5, 2], color: [1, 0.9, 0.8], intensity: 0.4, range: 6 }]);
		// 내장 샘플러를 모두 켜는 그리기 꼴. (램프 빛 묶음, 점광, 그림자까지 13 개)
		const allBuiltinOptions = {
			lightSet: rampLightSet,
			baseColorTexture: makeTexture(1, true),
			emissiveTexture: makeTexture(2, true),
			decalTexture: makeTexture(3, true),
			matcapTexture: makeTexture(4, true),
			angelRingTexture: makeTexture(5, true),
			normalTexture: makeTexture(6, false),
			maskTexture: makeTexture(7, false),
			shadeColorTexture: makeTexture(8, true),
			faceShadowTexture: makeTexture(9, false),
			hairHighlightStrength: 1,
			controlTexture: makeTexture(10, false),
			hairShiftScale: 1,
		};
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.8, width / height, 0.1, 20);
		const leftMatrix = Matrix4.createTranslation(-1, 0, 0);
		const rightMatrix = Matrix4.createTranslation(1, 0, 0);
		const drawFrame = (drawList) => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0.1, 0.1, 0.12, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			for (const draw of drawList) {
				renderer.drawMesh(mesh, draw.matrix, draw.options);
			}
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const countDifferentPixels = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
					count += 1;
				}
			}
			return count;
		};
		const plainDraw = { matrix: leftMatrix, options: { hasOutline: true } };
		const reference = drawFrame([plainDraw]);

		// 1. 넘는 그리기: 머티리얼 텍스처 8 + 내장 13 = 21. 건너뛰고 한 번 알림.
		const overOptions = Object.assign({ material: wide.material, textures: wide.textures }, allBuiltinOptions);
		const overCount = readToonSolidSamplerCount(wide.material);
		const overFrames = [drawFrame([plainDraw, { matrix: rightMatrix, options: overOptions }]), drawFrame([plainDraw, { matrix: rightMatrix, options: overOptions }])];
		const overErrors = errorList.slice();
		// 1-1. 옛 꼴 hairShiftTexture 로 같은 갈래를 켠 넘는 그리기. (같은 열쇠라 다시 알리지 않고 건너뛴다)
		const legacyOverOptions = Object.assign({}, overOptions, { controlTexture: undefined, hairShiftScale: undefined, hairShiftTexture: makeTexture(13, false) });
		const legacyOverFrame = drawFrame([plainDraw, { matrix: rightMatrix, options: legacyOverOptions }]);
		const legacyOverErrorCount = errorList.length;
		// 2. 넘지 않는 그리기: 같은 머티리얼에 내장 갈래를 적게. (모든 갈래를 켠 몸은 없어도 그린다)
		const fitOptions = { material: wide.material, textures: wide.textures, lightSet: rampLightSet, baseColorTexture: makeTexture(11, true), normalTexture: makeTexture(12, false) };
		const fitFrame = drawFrame([plainDraw, { matrix: rightMatrix, options: fitOptions }]);
		const plainFitFrame = drawFrame([plainDraw, { matrix: rightMatrix, options: { material: wide.material, textures: wide.textures, receivesShadow: false } }]);
		const errorCountAfterFit = errorList.length;
		// 3. 한도에 꼭 맞는 그리기: 머티리얼 텍스처 3 + 내장 13 = 16.
		const narrowOptions = Object.assign({ material: narrow.material, textures: narrow.textures }, allBuiltinOptions);
		const narrowFrame = drawFrame([plainDraw, { matrix: rightMatrix, options: narrowOptions }]);
		const errorCountAfterNarrow = errorList.length;
		// 4. 모서리 어둠을 더하면 17: 모서리 어둠 없이 그린다. (모서리 어둠을 걸지 않고 그린 것과 바이트까지 같다)
		const ambientOcclusionTexture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, ambientOcclusionTexture);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
		gl.bindTexture(gl.TEXTURE_2D, null);
		renderer.setAmbientOcclusionTexture(ambientOcclusionTexture, 0.5);
		const narrowAmbientOcclusionFrame = drawFrame([{ matrix: rightMatrix, options: narrowOptions }]);
		const ambientOcclusionSkippedDrawCount = renderer.getFrameStatistics().ambientOcclusionSkippedDrawCount;
		// 4-1. 품질 덜기(toonFeatureMask)로 매트캡을 덜면 16 이라 모서리 어둠을 그대로 건다. (덜어 낸 갈래는 프로그램 열쇠에서 빠진다)
		renderer.setFeatureQualityMask(ToonRenderer.readFeatureQualityMask(["matcap"]));
		drawFrame([{ matrix: rightMatrix, options: narrowOptions }]);
		const reducedSkippedDrawCount = renderer.getFrameStatistics().ambientOcclusionSkippedDrawCount;
		const reducedSamplerCount = readToonSolidSamplerCount(narrow.material, true, ["matcap"]);
		renderer.setFeatureQualityMask(0);
		renderer.setAmbientOcclusionTexture(null);
		const narrowPlainFrame = drawFrame([{ matrix: rightMatrix, options: narrowOptions }]);
		const plainSkippedDrawCount = renderer.getFrameStatistics().ambientOcclusionSkippedDrawCount;
		const ambientOcclusionErrors = errorList.slice(errorCountAfterNarrow);
		// 5. prepareMaterial 과 프로그램 반환.
		const errorCountBeforePrepare = errorList.length;
		const prepareWarnings = [];
		const originalWarn = console.warn;
		console.warn = (...argumentList) => prepareWarnings.push(argumentList.join(" "));
		const prepareWide = renderer.prepareMaterial(wide.material);
		renderer.prepareMaterial(wide.material);
		const prepareNarrow = renderer.prepareMaterial(narrow.material);
		console.warn = originalWarn;
		const prepareErrors = errorList.slice(errorCountBeforePrepare);
		return {
			limit: TOON_MAXIMUM_SOLID_SAMPLERS,
			overCount: overCount,
			wideSamplerCount: wide.material.getSamplerCount(),
			overSkipped: overFrames.map((frame) => countDifferentPixels(frame, reference)),
			overErrors: overErrors,
			legacyOverSkipped: countDifferentPixels(legacyOverFrame, reference),
			legacyOverErrorCount: legacyOverErrorCount,
			fitDrawn: countDifferentPixels(fitFrame, reference),
			plainFitDrawn: countDifferentPixels(plainFitFrame, reference),
			errorCountAfterFit: errorCountAfterFit,
			narrowDrawn: countDifferentPixels(narrowFrame, reference),
			errorCountAfterNarrow: errorCountAfterNarrow,
			ambientOcclusionDifference: countDifferentPixels(narrowAmbientOcclusionFrame, narrowPlainFrame),
			ambientOcclusionDrawn: countDifferentPixels(narrowPlainFrame, drawFrame([])),
			ambientOcclusionErrors: ambientOcclusionErrors,
			ambientOcclusionSkippedDrawCount: ambientOcclusionSkippedDrawCount,
			reducedSkippedDrawCount: reducedSkippedDrawCount,
			reducedSamplerCount: reducedSamplerCount,
			plainSkippedDrawCount: plainSkippedDrawCount,
			prepareWide: prepareWide,
			prepareNarrow: prepareNarrow,
			prepareErrors: prepareErrors,
			prepareWarnings: prepareWarnings,
			wideSolidProgram: renderer.getSolidProgram(wide.material) !== null,
			wideOutlineProgram: renderer.getOutlineProgram(wide.material) !== null,
			error: gl.getError(),
		};
	});
}
finally {
	await browser.close();
	server.close();
}

console.log("  넘는 그리기 샘플러 " + result.overCount + " 개: 바뀐 화소 " + result.overSkipped.join(", ") + ", 알림 " + JSON.stringify(result.overErrors));
console.log("  넘지 않는 그리기 화소 " + result.fitDrawn + ", " + result.plainFitDrawn + ", 한도에 꼭 맞는 그리기 화소 " + result.narrowDrawn + ", 모서리 어둠 뺌 알림 " + JSON.stringify(result.ambientOcclusionErrors));
check(result.limit === 16, "한도 16");
check(result.wideSamplerCount === 8 && result.overCount === 21, "머티리얼 텍스처 8 개 + 내장 13 개 = 21 (" + result.wideSamplerCount + ", " + result.overCount + ")");
check(result.overSkipped[0] === 0 && result.overSkipped[1] === 0, "넘는 그리기는 그림자, 바깥선, 몸 모두 건너뜀 (바뀐 화소 " + result.overSkipped.join(", ") + ")");
check(result.overErrors.length === 1, "넘는 그리기 알림은 한 번 (" + result.overErrors.length + ")");
check(result.overErrors[0].kind === "shaderBuildFailed" && result.overErrors[0].name.includes("wideProbe"), "알림의 kind 와 머티리얼 이름");
check(result.overErrors[0].message.includes("21 개") && result.overErrors[0].message.includes("머티리얼 텍스처 8 개") && result.overErrors[0].message.includes("내장 13 개") && result.overErrors[0].message.includes("controlTexture"), "알림 글이 무엇이 몇 개인지 말함 (" + result.overErrors[0].message + ")");
check(result.legacyOverSkipped === 0 && result.legacyOverErrorCount === 1, "옛 꼴 hairShiftTexture 로 넘는 그리기도 건너뛰고 다시 알리지 않음 (바뀐 화소 " + result.legacyOverSkipped + ", 알림 " + result.legacyOverErrorCount + ")");
check(result.fitDrawn > 500 && result.plainFitDrawn > 500, "같은 머티리얼도 켠 갈래가 적으면 그림 (" + result.fitDrawn + ", " + result.plainFitDrawn + ")");
check(result.errorCountAfterFit === 1, "넘지 않는 그리기는 알리지 않음");
check(result.narrowDrawn > 500 && result.errorCountAfterNarrow === 1, "한도에 꼭 맞는 16 개는 그대로 그림");
check(result.ambientOcclusionDrawn > 500 && result.ambientOcclusionDifference === 0, "모서리 어둠을 더하면 넘는 그리기는 모서리 어둠 없이 그림 (걸지 않은 것과 다른 화소 " + result.ambientOcclusionDifference + ")");
check(result.ambientOcclusionErrors.length === 1 && result.ambientOcclusionErrors[0].message.includes("모서리 어둠 없이") && result.ambientOcclusionErrors[0].message.includes("ambientOcclusionTexture"), "모서리 어둠을 뺀 것을 한 번 알림");
check(result.ambientOcclusionSkippedDrawCount === 1 && result.plainSkippedDrawCount === 0, "프레임 통계의 모서리 어둠 건너뛴 그리기 수 (" + result.ambientOcclusionSkippedDrawCount + ", " + result.plainSkippedDrawCount + ")");
check(result.reducedSamplerCount === 16 && result.reducedSkippedDrawCount === 0, "품질 덜기로 매트캡을 덜면 모서리 어둠을 건너뛰지 않음 (" + result.reducedSamplerCount + ", " + result.reducedSkippedDrawCount + ")");
check(result.prepareWide === false && result.prepareNarrow === true, "prepareMaterial 은 모든 갈래를 켠 몸이 넘으면 false (" + result.prepareWide + ", " + result.prepareNarrow + ")");
check(result.prepareErrors.length === 0, "prepareMaterial 은 그리기가 되므로 오류 길로 알리지 않음 (" + result.prepareErrors.length + ")");
check(result.prepareWarnings.length === 1 && result.prepareWarnings[0].includes("wideProbe"), "prepareMaterial 이 넘는 것을 한 번 경고 (" + result.prepareWarnings.length + ")");
check(!result.wideSolidProgram && result.wideOutlineProgram, "모든 갈래를 켠 몸이 넘는 머티리얼은 몸 프로그램 없이 바깥선과 그림자 깊이만 지음");
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
console.log("툰 몸 조각 셰이더 샘플러 한도 크롬 시험 통과 (" + checkCount + " 검사)");

//==============================================================================
// 품질 덜기(setFeatureQualityMask)를 건 렌더러가 변형을 짓는 동안 대신 그리는 화면 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonqualitymaskfallbackchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 같은 장면을 렌더러 둘로 한 프레임씩 그려 화면을 바이트까지 견준다.
//   하나는 처음 보는 변형을 맡기고 모든 갈래를 켠 기본 몸으로 그리는 렌더러(setAsyncProgramBuild(true), 첫 프레임은 기본 몸), 하나는 그 자리에서 덜어 낸 변형을 짓는 렌더러다.
//   품질 덜기가 지운 갈래(림, 하이라이트, 스포트라이트, 점광 줄어듦, 빛남 텍스처, 매트캡, 점광 고리)는 기본 몸으로 그리는 동안에도 보이지 않아야 한다. (짓는 동안의 화면 = 다 지은 뒤의 화면)
// - 덜기를 걸지 않은 화면과는 달라야 한다. (지운 갈래가 정말 화면에 나오는 장면인지 확인)
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>toonqualitymaskfallback</title><body><canvas id=\"canvas\" width=\"128\" height=\"96\"></canvas></body>");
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
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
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
	result = await page.evaluate(async () => {
		const { ToonRenderer, MeshBuilder, createBoxGeometry, createSphereGeometry, Matrix4, Vector3, Camera3D } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const width = canvas.width;
		const height = canvas.height;
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		// 그리기마다 쓴 몸 프로그램의 조각 셰이더 소스. (linkProgram, useProgram, 그리기 호출을 가로챈다)
		const fragmentSourceTable = new WeakMap();
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			for (const shader of gl.getAttachedShaders(program)) {
				if (gl.getShaderParameter(shader, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER) {
					fragmentSourceTable.set(program, gl.getShaderSource(shader));
				}
			}
			return originalLinkProgram(program);
		};
		let currentProgram = null;
		let bodySourceList = [];
		const originalUseProgram = gl.useProgram.bind(gl);
		gl.useProgram = (program) => {
			currentProgram = program;
			return originalUseProgram(program);
		};
		for (const name of ["drawElements", "drawElementsInstanced"]) {
			const original = gl[name].bind(gl);
			gl[name] = (...argumentList) => {
				const source = currentProgram !== null ? fragmentSourceTable.get(currentProgram) : undefined;
				if (source !== undefined && source.includes("ToonLighting lighting = readLighting(surface);")) {
					bodySourceList.push(source);
				}
				return original(...argumentList);
			};
		}
		const camera = new Camera3D();
		camera.setPerspective(0.9, 0.1, 50);
		camera.setAspectRatio(width / height);
		camera.lookAt(Vector3.create(0, 2.4, 5), Vector3.create(0, 0.3, 0), Vector3.create(0, 1, 0));
		const pointLightList = [
			{ position: [-1.2, 1.4, 1.2], color: [1, 0.6, 0.3], intensity: 2.5, range: 5, decay: 2 },
			{ position: [1.2, 2.4, 0.8], color: [0.4, 0.7, 1], intensity: 3, range: 6, decay: 2, direction: [-0.3, -1, -0.2], innerConeAngle: 0.3, outerConeAngle: 0.6 },
		];
		const glowData = new Uint8Array([255, 80, 40, 255, 40, 255, 80, 255, 40, 80, 255, 255, 255, 255, 40, 255]);
		const matcapData = new Uint8Array([60, 60, 70, 255, 255, 255, 255, 255, 60, 60, 70, 255, 160, 160, 180, 255]);
		const floorMatrix = Matrix4.createTranslation(0, -0.05, 0);
		floorMatrix.multiply(Matrix4.createScale(6, 0.1, 5));
		// 장면 하나 그리기. (렌더러를 새로 짓고 한 프레임 그린 화면과 그 프레임의 몸 소스를 돌려준다)
		const drawScene = (featureNameList, isAsync) => {
			const renderer = new ToonRenderer(gl);
			renderer.setAsyncProgramBuild(isAsync);
			renderer.setFeatureQualityMask(featureNameList !== null ? ToonRenderer.readFeatureQualityMask(featureNameList) : 0);
			renderer.setRimLight([0.9, 0.8, 1], 3, 0.6);
			renderer.setSpecular(0.6, 24, 0);
			renderer.setPointLights(pointLightList);
			const builder = new MeshBuilder();
			builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c0a080", { hasOutline: false });
			const boxMesh = renderer.createMesh(builder.readArrays());
			const sphereBuilder = new MeshBuilder();
			sphereBuilder.addPart(createSphereGeometry(0.6, 20, 14), Matrix4.createIdentity(), "#8090c0", { hasOutline: false });
			const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
			const glowTexture = renderer.createTexture({ width: 2, height: 2, data: glowData }, { isMipmapped: false });
			const matcapTexture = renderer.createTexture({ width: 2, height: 2, data: matcapData }, { isMipmapped: false });
			bodySourceList = [];
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0.1, 0.1, 0.12, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(boxMesh, Matrix4.createTranslation(-0.9, 0.5, 0), { emissiveTexture: glowTexture, emissiveIntensity: 0.8 });
			renderer.drawMesh(sphereMesh, Matrix4.createTranslation(0.9, 0.6, 0), { matcapTexture: matcapTexture, matcapStrength: 0.6 });
			renderer.drawMesh(boxMesh, floorMatrix, {});
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			const sourceList = bodySourceList;
			bodySourceList = [];
			renderer.deleteTexture(glowTexture);
			renderer.deleteTexture(matcapTexture);
			renderer.destroy();
			return { pixels: pixels, sourceList: sourceList };
		};
		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; ++index) {
				if (first[index] !== second[index]) {
					count += 1;
				}
			}
			return count;
		};
		const caseList = [
			["rim", "specular", "pointSpot", "pointDecay", "emissiveTexture", "matcap"],
			["pointLights", "rim"],
		];
		const unmasked = drawScene(null, false);
		const caseResultList = [];
		for (const featureNameList of caseList) {
			const fallback = drawScene(featureNameList, true);
			const variant = drawScene(featureNameList, false);
			caseResultList.push({
				name: featureNameList.join(","),
				different: countDifferent(fallback.pixels, variant.pixels),
				unmaskedDifferent: countDifferent(unmasked.pixels, variant.pixels),
				fallbackDrawCount: fallback.sourceList.length,
				fallbackVariantCount: fallback.sourceList.filter((source) => source.includes("#define TOON_NO_")).length,
				variantDrawCount: variant.sourceList.length,
				variantMaskedCount: variant.sourceList.filter((source) => source.includes("#define TOON_NO_RIM\n")).length,
			});
		}
		return { caseResultList: caseResultList, isParallelCompile: gl.getExtension("KHR_parallel_shader_compile") !== null, error: gl.getError() };
	});
}
finally {
	await browser.close();
	server.close();
}
checkEqual(result.error, 0, "GL 오류 없음");
// 병렬 컴파일 확장이 없는 크롬(GPU 가 없는 기계의 소프트웨어 렌더러)에서는 엔진이 맡기지 않고 그 자리에서 변형을 지어 첫 프레임부터 변형으로 그린다. (대신 그리는 기본 몸이 없다)
if (!result.isParallelCompile) {
	console.log("건너뜀: 이 크롬은 KHR_parallel_shader_compile 을 주지 않아 맡기는 렌더러의 첫 프레임은 보지 않음 (소프트웨어 렌더러)");
}
for (const caseResult of result.caseResultList) {
	console.log("  " + caseResult.name + ": 다른 바이트 " + caseResult.different + ", 덜기 없는 화면과 다른 바이트 " + caseResult.unmaskedDifferent + ", 몸 그리기 " + caseResult.fallbackDrawCount + "/" + caseResult.variantDrawCount);
	checkEqual(caseResult.fallbackDrawCount, 3, caseResult.name + ": 맡기는 렌더러가 몸 셋을 그렸다");
	if (result.isParallelCompile) {
		checkEqual(caseResult.fallbackVariantCount, 0, caseResult.name + ": 맡기는 렌더러의 첫 프레임은 모든 갈래를 켠 기본 몸으로 그린다");
	}
	checkEqual(caseResult.variantMaskedCount, 3, caseResult.name + ": 그 자리에서 짓는 렌더러는 덜어 낸 변형으로 그린다");
	check(caseResult.unmaskedDifferent > 100, caseResult.name + ": 덜어 낸 갈래가 화면에 나오는 장면이다 (" + caseResult.unmaskedDifferent + ")");
	checkEqual(caseResult.different, 0, caseResult.name + ": 기본 몸으로 그린 화면이 덜어 낸 변형의 화면과 바이트까지 같다");
}
finish("toonqualitymaskfallbackchrome");

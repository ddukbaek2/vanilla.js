//==============================================================================
// ToonRenderer.readProgramSources 의 기능 변형 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonprogramsourcevariantchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 그리기 줄에 기능이 다른 그리기 넷(텍스처 없음, 바탕 텍스처, 그림자 받기 끔과 림 빛, 알파 시험 그림자)을 담고
//   해 그림자와 화면을 그려 렌더러가 링크한 프로그램마다 두 셰이더의 소스 글을 적는다. (linkProgram 을 가로채 붙은 셰이더의 소스를 읽는다)
// - 그리기 줄의 readProgramRequests 가 준 요청마다 readProgramSources(머티리얼, 인스턴스 꼴, false, 색 공간, 모프, 그리기 낱말, 빛 낱말, 알파 시험 그림자) 의
//   소스 짝이 모두 렌더러가 링크한 짝에 있고, 렌더러가 링크한 짝은 모두 readProgramSources 의 기본(전부 켠 몸)과 요청마다의 결과 안에 있다.
//   (ShaderWarmer 에 넘긴 소스가 렌더러가 짓는 소스와 바이트까지 같아야 브라우저 프로그램 캐시에 걸린다)
// - 낱말을 주지 않은 readProgramSources 는 예전과 같은 세 개(전부 켠 몸, 바깥선, 그림자 깊이)이고, 알파 시험 그림자를 주면 넷째(알파 시험 그림자 깊이)가 붙는다.
// - 새 컨텍스트 둘(KHR_parallel_shader_compile 을 쓰는 것과 막은 것)에서 같은 장면을 prewarmDrawQueue 로 미리 지은 뒤 해 그림자와 화면을 그리면 linkProgram 이 0 번이다. (알파 시험 그림자 깊이도 미리 짓는다, 몸마다 점광 고리를 켠 짝도 지어 미리 짓기는 그 수만큼 더 링크한다)
// - 버리기 문(alphaTest), 점광 고리(pointLights), 반사광(specular) 갈래: alphaCutoff 를 주지 않은 몸, 점광이 없는 몸, 하이라이트가 0 인 몸은 그 갈래를 지운 변형이다.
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
		response.end("<!doctype html><title>toonprogramsourcevariant</title><body><canvas id=\"canvas\" width=\"64\" height=\"48\"></canvas></body>");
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
		const { ToonRenderer, ToonDrawQueue, MeshBuilder, createBoxGeometry, ShadowMap, Matrix4, Vector3, Camera3D } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		// 링크한 프로그램의 소스 짝 적기.
		const linkedPairSet = new Set();
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			let vertexSource = "";
			let fragmentSource = "";
			for (const shader of gl.getAttachedShaders(program)) {
				if (gl.getShaderParameter(shader, gl.SHADER_TYPE) === gl.VERTEX_SHADER) {
					vertexSource = gl.getShaderSource(shader);
				}
				else {
					fragmentSource = gl.getShaderSource(shader);
				}
			}
			linkedPairSet.add(vertexSource + "\u0000" + fragmentSource);
			return originalLinkProgram(program);
		};
		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c0a080", { hasOutline: false });
		const mesh = renderer.createMesh(builder.readArrays());
		const texture = renderer.createTexture({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 0, 255, 255, 255, 255]) }, { isMipmapped: false });
		const rimLightSet = renderer.createLightSet();
		rimLightSet.setRimLight([0.4, 0.4, 0.5], 3);
		const optionsList = [
			{ hasOutline: false },
			{ hasOutline: false, baseColorTexture: texture },
			{ hasOutline: false, receivesShadow: false, lightSet: rimLightSet },
			{ hasOutline: false, baseColorTexture: texture, alphaCutoff: 0.5 },
		];
		const queue = new ToonDrawQueue();
		for (let index = 0; index < optionsList.length; ++index) {
			queue.addMesh(mesh, Matrix4.createTranslation(index * 1.5 - 2.25, 0, 0), optionsList[index]);
		}
		const camera = new Camera3D();
		camera.setPerspective(0.9, 0.1, 50);
		camera.setAspectRatio(64 / 48);
		camera.lookAt(Vector3.create(0, 3, 6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const shadowMap = new ShadowMap(gl, 256);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.3, -1, -0.2), 4, 0.1, 20);
		queue.drawShadows(renderer, shadowMap);
		renderer.setShadow(shadowMap, 0.7);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, 64, 48);
		queue.draw(renderer, camera);
		const requests = queue.readProgramRequests(renderer).requests;
		const pairOf = (source) => source.vertexShader + "\u0000" + source.fragmentShader;
		const expectedPairSet = new Set(ToonRenderer.readProgramSources().map(pairOf));
		let missingCount = 0;
		let variantCount = 0;
		let alphaTestedCount = 0;
		let noAlphaTestCount = 0;
		let noPointLightsCount = 0;
		let noSpecularCount = 0;
		const sourceLengthList = [];
		for (const request of requests) {
			const sources = ToonRenderer.readProgramSources(request.material, request.instanceLayout, false, undefined, request.isMorphed, request.featureMask, request.lightFeatureMask, request.isShadowAlphaTested);
			sourceLengthList.push(sources.length);
			variantCount += sources[0].fragmentShader.includes("#define TOON_NO_") ? 1 : 0;
			alphaTestedCount += request.isShadowAlphaTested ? 1 : 0;
			noAlphaTestCount += sources[0].fragmentShader.includes("#define TOON_NO_ALPHA_TEST") ? 1 : 0;
			noPointLightsCount += sources[0].fragmentShader.includes("#define TOON_NO_POINT_LIGHTS") ? 1 : 0;
			noSpecularCount += sources[0].fragmentShader.includes("#define TOON_NO_SPECULAR") ? 1 : 0;
			for (const source of sources) {
				const pair = pairOf(source);
				expectedPairSet.add(pair);
				if (!linkedPairSet.has(pair)) {
					missingCount += 1;
				}
			}
		}
		let unexpectedCount = 0;
		for (const pair of linkedPairSet) {
			if (!expectedPairSet.has(pair)) {
				unexpectedCount += 1;
			}
		}
		// 미리 짓기 뒤 첫 그림자와 화면의 링크 수. (새 컨텍스트, isParallelBlocked 면 병렬 컴파일 확장을 막는다)
		const countLinksAfterPrewarm = async (isParallelBlocked) => {
			const prewarmCanvas = document.createElement("canvas");
			prewarmCanvas.width = 64;
			prewarmCanvas.height = 48;
			const prewarmGl = prewarmCanvas.getContext("webgl2", { antialias: false });
			if (isParallelBlocked) {
				const originalGetExtension = prewarmGl.getExtension.bind(prewarmGl);
				prewarmGl.getExtension = (name) => {
					return name === "KHR_parallel_shader_compile" ? null : originalGetExtension(name);
				};
			}
			let linkCount = 0;
			const originalPrewarmLinkProgram = prewarmGl.linkProgram.bind(prewarmGl);
			prewarmGl.linkProgram = (program) => {
				linkCount += 1;
				return originalPrewarmLinkProgram(program);
			};
			const prewarmRenderer = new ToonRenderer(prewarmGl);
			const prewarmBuilder = new MeshBuilder();
			prewarmBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c0a080", { hasOutline: false });
			const prewarmMesh = prewarmRenderer.createMesh(prewarmBuilder.readArrays());
			const prewarmTexture = prewarmRenderer.createTexture({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 0, 255, 255, 255, 255]) }, { isMipmapped: false });
			const prewarmLightSet = prewarmRenderer.createLightSet();
			prewarmLightSet.setRimLight([0.4, 0.4, 0.5], 3);
			const prewarmOptionsList = [
				{ hasOutline: false },
				{ hasOutline: false, baseColorTexture: prewarmTexture },
				{ hasOutline: false, receivesShadow: false, lightSet: prewarmLightSet },
				{ hasOutline: false, baseColorTexture: prewarmTexture, alphaCutoff: 0.5 },
			];
			const prewarmQueue = new ToonDrawQueue();
			for (let index = 0; index < prewarmOptionsList.length; ++index) {
				prewarmQueue.addMesh(prewarmMesh, Matrix4.createTranslation(index * 1.5 - 2.25, 0, 0), prewarmOptionsList[index]);
			}
			const prewarm = prewarmRenderer.prewarmDrawQueue(prewarmQueue);
			await prewarm.wait();
			const isReady = prewarm.isReady();
			const linkCountBeforeDraw = linkCount;
			const prewarmShadowMap = new ShadowMap(prewarmGl, 256);
			prewarmShadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.3, -1, -0.2), 4, 0.1, 20);
			linkCount = 0;
			prewarmQueue.drawShadows(prewarmRenderer, prewarmShadowMap);
			prewarmRenderer.setShadow(prewarmShadowMap, 0.7);
			prewarmGl.bindFramebuffer(prewarmGl.FRAMEBUFFER, null);
			prewarmGl.viewport(0, 0, 64, 48);
			prewarmQueue.draw(prewarmRenderer, camera);
			const drawLinkCount = linkCount;
			const prewarmError = prewarmGl.getError();
			prewarmShadowMap.destroy();
			prewarmRenderer.destroy();
			return { isReady: isReady, linkCountBeforeDraw: linkCountBeforeDraw, drawLinkCount: drawLinkCount, error: prewarmError };
		};
		const parallelPrewarm = await countLinksAfterPrewarm(false);
		const blockedPrewarm = await countLinksAfterPrewarm(true);
		const defaultSources = ToonRenderer.readProgramSources();
		const fullSources = ToonRenderer.readProgramSources(null, null, false, undefined, false, -1, 0, true);
		const error = gl.getError();
		shadowMap.destroy();
		renderer.destroy();
		return {
			requestCount: requests.length,
			variantCount,
			alphaTestedCount,
			noAlphaTestCount,
			noPointLightsCount,
			noSpecularCount,
			sourceLengthList,
			linkedCount: linkedPairSet.size,
			missingCount,
			unexpectedCount,
			defaultLength: defaultSources.length,
			fullLength: fullSources.length,
			isFullSame: pairOf(fullSources[0]) === pairOf(defaultSources[0]) && pairOf(fullSources[2]) === pairOf(defaultSources[2]),
			hasAlphaTestDiscard: fullSources.length > 3 && fullSources[3].fragmentShader.includes("discard"),
			parallelPrewarm,
			blockedPrewarm,
			error,
		};
	});
}
finally {
	await browser.close();
	server.close();
}
checkEqual(result.error, 0, "GL 오류 없음");
checkEqual(result.requestCount, 4, "그리기 넷이 서로 다른 요청 넷");
checkEqual(result.variantCount, 4, "네 요청 모두 기능을 지운 몸 변형");
checkEqual(result.alphaTestedCount, 1, "알파 시험 그림자 요청은 하나");
checkEqual(result.noAlphaTestCount, 3, "alphaCutoff 를 주지 않은 셋의 몸은 버리기 문을 뺀 변형 (TOON_NO_ALPHA_TEST)");
checkEqual(result.noPointLightsCount, 4, "점광이 없는 빛 묶음의 몸은 모두 점광 고리를 뺀 변형 (TOON_NO_POINT_LIGHTS)");
checkEqual(result.noSpecularCount, 4, "하이라이트 세기 0 인 빛 묶음의 몸은 모두 반사광을 뺀 변형 (TOON_NO_SPECULAR)");
checkEqual(result.sourceLengthList.join(","), "3,3,3,4", "알파 시험 그림자 요청만 넷째 소스가 붙는다");
checkEqual(result.missingCount, 0, "readProgramSources 의 소스 짝이 모두 렌더러가 링크한 짝에 있다");
checkEqual(result.unexpectedCount, 0, "렌더러가 링크한 짝이 모두 readProgramSources 결과 안에 있다");
checkEqual(result.defaultLength, 3, "낱말 없이 부른 readProgramSources 는 세 개");
checkEqual(result.fullLength, 4, "알파 시험 그림자를 주면 네 개");
checkEqual(result.isFullSame, true, "그리기 낱말 -1 은 전부 켠 몸과 그림자 깊이 그대로");
checkEqual(result.hasAlphaTestDiscard, true, "넷째는 알파 시험으로 버리는 그림자 깊이");
for (const [name, prewarmResult] of [["병렬 컴파일", result.parallelPrewarm], ["병렬 컴파일 없음", result.blockedPrewarm]]) {
	checkEqual(prewarmResult.error, 0, name + ": GL 오류 없음");
	checkEqual(prewarmResult.isReady, true, name + ": 미리 짓기가 끝남");
	// 미리 짓기는 몸마다 점광 고리를 켠 짝도 짓는다. (점광이 처음 나타나는 프레임이 끊기지 않게, 요청 넷마다 하나)
	checkEqual(prewarmResult.linkCountBeforeDraw, result.linkedCount + result.requestCount, name + ": 미리 짓기가 링크한 수가 그려서 링크한 수에 점광 고리 짝 넷을 더한 것과 같다");
	checkEqual(prewarmResult.drawLinkCount, 0, name + ": 미리 짓기 뒤 그림자와 화면에서 링크 없음");
}
console.log("toonprogramsourcevariantchrome: 링크한 짝 " + result.linkedCount + ", 요청 " + result.requestCount);
finish("toonprogramsourcevariantchrome");

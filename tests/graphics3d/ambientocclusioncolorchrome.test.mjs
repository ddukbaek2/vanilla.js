//==============================================================================
// 모서리 어둠의 색(PostProcessStack.setAmbientOcclusionColor, setAmbientOcclusionMultiBounce) 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/ambientocclusioncolorchrome.test.mjs [--print])
// - 헤드리스 크롬(창을 띄우지 않는다)에서 160 x 100 판에 바닥 하나를 그리고, 바닥 위에 선 캡슐 하나로 어둡힌다. (캡슐은 그리지 않는다) 러스트 판 시험(src/graphics3d/ambientocclusioncolortests.rs)과 같은 장면, 같은 기준이다.
// - 툰 몸과 LitMaterial 로 같은 바닥을 그린다. 바탕빛 1 만 비춘 화면의 값을 선형으로 되돌린 것이 바탕색 ρ 이고, 모서리 어둠 판의 r 이 보임 A 다.
// - 처음 값(검정, 끔)을 건 것은 건 적 없는 것과 바이트까지 같다. 트인 곳은 무엇을 걸어도 그대로다.
// - 고정 색 ρ x mix(색, 1, A), 다중 반사 ρ x max(A, G(A, ρ)), 둘 다 주면 다중 반사, 직접 빛 몫 해 x ρ x (1 - 몫 x (1 - o)) 이 탐침 넷에서 손셈과 TOLERANCE 안이다.
// - 그린 뒤 렌더러의 색이 처음 값으로 돌아온다. 미리 지으면 첫 그리기가 프로그램을 짓지 않는다. GL 오류가 없다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
// 화면 값과 손셈의 차이 한도. (바탕색을 8 비트 화면에서 되돌린 오차와 끝의 8 비트 반올림)
const TOLERANCE = 1.5;

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>ambientocclusioncolor</title><body></body>");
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

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 와 탐침 값을 돌려준다)
//==============================================================================
async function runPageTest(tolerance) {
	const { PostProcessStack, ToonRenderer, LitMaterial, DrawQueue3D, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
	const WIDTH = 160;
	const HEIGHT = 100;
	const PROBE_LIST = [[82, 46], [92, 42], [100, 40], [20, 20]]; // 캡슐 가까이에서 멀리로, 끝은 트인 곳.
	const resultList = [];
	const probeList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const canvas = Object.assign(document.createElement("canvas"), { width: WIDTH, height: HEIGHT });
	const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
	let linkCount = 0;
	const originalLinkProgram = gl.linkProgram.bind(gl);
	gl.linkProgram = (program) => {
		linkCount += 1;
		return originalLinkProgram(program);
	};
	const camera = new Camera3D();
	camera.setPerspective(0.75, 0.1, 40);
	camera.setAspectRatio(WIDTH / HEIGHT);
	camera.lookAt(Vector3.create(2.5, 3, 3.5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	const capsuleOcclusion = { capsules: [{ start: [0, 0.35, 0], end: [0, 1.25, 0], radius: 0.3 }] };
	const createScene = () => {
		const renderer = new ToonRenderer(gl);
		renderer.setHdrOutput(false);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(8, 0.2, 8), Matrix4.createTranslation(0, -0.1, 0), "#d09050", { hasOutline: false });
		const floorMesh = renderer.createMesh(builder.readArrays());
		const postProcess = new PostProcessStack(gl, WIDTH, HEIGHT, { depthBits: 24, useFloatColor: false });
		postProcess.setBloom(false, 0, 1, 2);
		postProcess.setCapsuleOcclusion(capsuleOcclusion);
		return { renderer, floorMesh, postProcess };
	};
	const readFramePixels = () => {
		const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
		gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const createQueue = (scene, material) => {
		const queue = new DrawQueue3D();
		queue.setPostProcess(scene.postProcess);
		queue.addMesh(scene.floorMesh, Matrix4.createIdentity(), material !== null ? { material: material } : {});
		return queue;
	};
	const drawFrame = (scene, material) => {
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, WIDTH, HEIGHT);
		scene.postProcess.begin([0, 0, 0]);
		createQueue(scene, material).draw(scene.renderer, camera);
		scene.postProcess.end(null, [0, 0, WIDTH, HEIGHT]);
		return readFramePixels();
	};
	const readOcclusionPixels = (scene) => {
		const framebuffer = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene.postProcess.getAmbientOcclusionTexture(), 0);
		const pixels = readFramePixels();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.deleteFramebuffer(framebuffer);
		return pixels;
	};
	const readPixel = (pixels, [x, y]) => Array.from(pixels.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3));
	const isSamePixels = (first, second) => first.every((value, index) => value === second[index]);
	const toLinear = (value) => Math.pow(value / 255, 2.2);
	const toScreen = (value) => Math.pow(Math.max(0, Math.min(1, value)), 1 / 2.2) * 255;
	const readMultiBounce = (visibility, albedo) => {
		const cubicTerm = 2.0404 * albedo - 0.3324;
		const squareTerm = 4.7951 * albedo - 0.6417;
		const linearTerm = 2.7552 * albedo + 0.6903;
		return Math.min(1, Math.max(visibility, ((visibility * cubicTerm - squareTerm) * visibility + linearTerm) * visibility));
	};
	const COLOR = [0.3, 0.1, 0.5];
	const DARK = [0, 0, 0];

	const scene = createScene();
	const { renderer, postProcess } = scene;
	check(postProcess.getAmbientOcclusionColor().join() === "0,0,0" && postProcess.isAmbientOcclusionMultiBounce() === false, "처음 값");
	const litMaterial = new LitMaterial({ name: "floor", metallic: 0, roughness: 1 });
	for (const [bodyName, material] of [["툰", null], ["Lit", litMaterial]]) {
		// 바탕빛만. (하늘과 땅이 모두 1 이라 화면의 선형 값이 바탕색이다)
		renderer.setLight([0, -1, 0], DARK, [1, 1, 1], [1, 1, 1]);
		postProcess.setAmbientOcclusionColor(DARK);
		postProcess.setAmbientOcclusionMultiBounce(false);
		postProcess.setCapsuleOcclusion(null);
		const openPixels = drawFrame(scene, material);
		postProcess.setCapsuleOcclusion(capsuleOcclusion);
		const plainPixels = drawFrame(scene, material);
		const occlusionPixels = readOcclusionPixels(scene);
		const visibilityList = PROBE_LIST.map((probe) => readPixel(occlusionPixels, probe)[0] / 255);
		const albedoList = PROBE_LIST.map((probe) => readPixel(openPixels, probe).map(toLinear));
		check(visibilityList[0] < 0.75 && visibilityList[1] > visibilityList[0] && visibilityList[2] < 1 && visibilityList[3] === 1, bodyName + ": 탐침의 보임 " + visibilityList.map((value) => value.toFixed(3)));
		const checkProbes = (pixels, name, readExpected) => {
			PROBE_LIST.forEach((probe, index) => {
				const actual = readPixel(pixels, probe);
				const expected = albedoList[index].map((albedo, channel) => toScreen(readExpected(albedo, visibilityList[index], channel)));
				probeList.push(bodyName + " " + name + " " + probe + ": " + actual + " (손셈 " + expected.map((value) => value.toFixed(1)) + ")");
				check(actual.every((value, channel) => Math.abs(value - expected[channel]) <= tolerance), bodyName + " " + name + " (" + probe + "): " + actual + " (손셈 " + expected.map((value) => value.toFixed(1)) + ")");
			});
		};
		checkProbes(plainPixels, "검정", (albedo, visibility) => albedo * visibility);
		postProcess.setAmbientOcclusionColor(COLOR);
		const coloredPixels = drawFrame(scene, material);
		checkProbes(coloredPixels, "고정 색", (albedo, visibility, channel) => albedo * (COLOR[channel] + (1 - COLOR[channel]) * visibility));
		postProcess.setAmbientOcclusionMultiBounce(true);
		const bouncedPixels = drawFrame(scene, material);
		checkProbes(bouncedPixels, "다중 반사", (albedo, visibility) => albedo * readMultiBounce(visibility, albedo));
		postProcess.setAmbientOcclusionColor(DARK);
		check(isSamePixels(drawFrame(scene, material), bouncedPixels), bodyName + ": 다중 반사를 켜면 색을 쓰지 않음");
		check(readPixel(coloredPixels, PROBE_LIST[3]).join() === readPixel(openPixels, PROBE_LIST[3]).join() && readPixel(bouncedPixels, PROBE_LIST[3]).join() === readPixel(openPixels, PROBE_LIST[3]).join(), bodyName + ": 트인 곳은 그대로");
		postProcess.setAmbientOcclusionMultiBounce(false);
		check(isSamePixels(drawFrame(scene, material), plainPixels), bodyName + ": 처음 값으로 돌리면 바이트까지 같음");
		check(renderer.getAmbientOcclusionColor().join() === "0,0,0" && !renderer.isAmbientOcclusionMultiBounce() && renderer.getAmbientOcclusionTexture() === null, bodyName + ": 그린 뒤 렌더러의 값이 돌아옴");

		// 직접 빛만. (해가 바로 위라 램프와 N.L 이 1, 직접 빛 몫 0.6)
		renderer.setLight([0, -1, 0], [1, 1, 1], DARK, DARK);
		postProcess.setAmbientOcclusionParameters(0.5, 0.5, 0.6);
		postProcess.setAmbientOcclusionColor(COLOR);
		postProcess.setCapsuleOcclusion(null);
		const sunPixels = drawFrame(scene, material);
		postProcess.setCapsuleOcclusion(capsuleOcclusion);
		const sunColoredPixels = drawFrame(scene, material);
		PROBE_LIST.forEach((probe, index) => {
			const actual = readPixel(sunColoredPixels, probe);
			const expected = readPixel(sunPixels, probe).map((value, channel) => {
				const occlusion = COLOR[channel] + (1 - COLOR[channel]) * visibilityList[index];
				return toScreen(toLinear(value) * (1 - 0.6 * (1 - occlusion)));
			});
			probeList.push(bodyName + " 직접 빛 " + probe + ": " + actual + " (손셈 " + expected.map((value) => value.toFixed(1)) + ")");
			check(actual.every((value, channel) => Math.abs(value - expected[channel]) <= tolerance), bodyName + " 직접 빛 몫 (" + probe + "): " + actual + " (손셈 " + expected.map((value) => value.toFixed(1)) + ")");
		});
		postProcess.setAmbientOcclusionParameters(0.5, 0.5, 0);
	}

	// 값 다듬기와 렌더러에 바로 걸기.
	postProcess.setAmbientOcclusionColor([-1, 0.5, 3]);
	check(postProcess.getAmbientOcclusionColor().join() === "0,0.5,1", "색은 0 ~ 1 로 자름");
	postProcess.setAmbientOcclusionColor(DARK);
	const directTexture = postProcess.getAmbientOcclusionTexture();
	renderer.setAmbientOcclusionTexture(directTexture);
	renderer.setAmbientOcclusionColor(COLOR, true);
	check(renderer.getAmbientOcclusionColor().join() === COLOR.join() && renderer.isAmbientOcclusionMultiBounce(), "렌더러에 바로 건 색");
	renderer.setAmbientOcclusionTexture(null);
	check(renderer.getAmbientOcclusionColor().join() === "0,0,0" && !renderer.isAmbientOcclusionMultiBounce(), "텍스처를 풀면 처음 값");

	// 미리 짓기. (색을 건 후처리의 줄을 미리 지으면 첫 그리기에서 링크하지 않는다)
	const freshScene = createScene();
	freshScene.renderer.setLight([0, -1, 0], [1, 1, 1], [0.4, 0.4, 0.4], [0.2, 0.2, 0.2]);
	freshScene.postProcess.setAmbientOcclusionColor(COLOR);
	const queue = createQueue(freshScene, null);
	queue.addMesh(freshScene.floorMesh, Matrix4.createTranslation(0, -1, 0), { material: litMaterial });
	await freshScene.renderer.prewarmDrawQueue(queue).wait();
	await freshScene.postProcess.prewarm({ isAmbientOcclusionPrepassDrawn: true }).wait();
	const linkCountBefore = linkCount;
	freshScene.postProcess.begin([0, 0, 0]);
	queue.draw(freshScene.renderer, camera);
	freshScene.postProcess.end(null, [0, 0, WIDTH, HEIGHT]);
	check(linkCount === linkCountBefore, "미리 지으면 첫 그리기에서 짓지 않음 (" + (linkCount - linkCountBefore) + ")");

	const errorCode = gl.getError();
	check(errorCode === gl.NO_ERROR, "GL 오류가 없다 (" + errorCode + ")");
	return { resultList, probeList };
}

const browser = await launchBrowser(puppeteer, { executablePath, headless: true, protocolTimeout: 540000, timeout: 180000 });
let result = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => console.log("페이지 오류: " + error.message));
	page.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warn") {
			console.log("콘솔: " + message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/", { timeout: 180000 });
	result = await page.evaluate(runPageTest, TOLERANCE);
}
finally {
	await browser.close();
	server.close();
}
if (process.argv.includes("--print")) {
	for (const probe of result.probeList) {
		console.log("  " + probe);
	}
}
for (const failure of result.resultList.filter((entry) => !entry.isPassed)) {
	console.log("  실패: " + failure.message);
}
for (const entry of result.resultList) {
	check(entry.isPassed, entry.message);
}
finish("모서리 어둠의 색 크롬 시험");

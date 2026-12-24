//==============================================================================
// 장면 미리 짓기 묶음(ShaderProgramPrewarmGroup)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/shaderprewarmgroupchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 후처리 효과(블룸, 블룸 해상도 배율 1/4, 글레어, FXAA, 톤매핑 neutral, 색 표, 모서리 어둠)를 켜고 화면 공간 바깥선을 건 툰 장면을 그린다.
//   장면에는 재질(셰이더 조각)을 쓴 그리기, 림 빛 묶음 그리기, 그림자 받기를 끈 그리기가 있고 렌더러는 품질 기능 덜기(setFeatureQualityMask, 노멀 맵, 하이라이트, 림)를 건다.
//   스키닝 렌더러는 거르기 hard 로 두고 첫 프레임에 PCSS 로 바꾼다.
// - 새 컨텍스트 둘(KHR_parallel_shader_compile 을 쓰는 것과 막은 것)마다: 미리 짓기 없이 첫 프레임은 프로그램을 링크하고,
//   ToonRenderer.prewarmDrawQueue, ToonPostProcess.prewarm, SkinnedModelRenderer.prewarm 을 묶음에 넣어 프레임마다 update(4) 로 끝낸 뒤 첫 프레임은 linkProgram 0 번이다.
//   묶음의 진행률은 0 에서 1 로 가고 끝낸 칸 수가 맡긴 칸 수와 같다. 두 갈래의 화면은 바이트까지 같다.
// - 기능 변형(가): 품질 기능 덜기를 건 렌더러가 그린 뒤, 그리기 줄의 readProgramRequests 요청마다 ToonRenderer.readProgramSources(모서리 어둠 몸)의 소스 짝이 렌더러가 링크한 짝에 모두 있다.
//   (ShaderWarmer 에 넘긴 소스가 렌더러가 짓는 소스와 바이트까지 같아야 브라우저 프로그램 캐시에 걸린다)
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
		response.end("<!doctype html><title>prewarmgroup</title><body></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
let result = null;
const errorMessageList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error") {
			errorMessageList.push(message.text());
		}
	});
	page.on("pageerror", (error) => {
		errorMessageList.push("pageerror: " + error.message);
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, ToonPostProcess, ToonScreenOutline, ToonDrawQueue, ToonToneMapping, SkinnedModelRenderer, ShadowFilter, ShaderProgramPrewarmGroup, MeshBuilder, createBoxGeometry, createSphereGeometry, readCubeColorLookup, Matrix4, Vector3 } = await import("/import.js");
		const width = 160;
		const height = 100;
		const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
		// 장면 하나를 새 컨텍스트에 짓기. (isParallelBlocked 면 병렬 컴파일 확장을 막는다)
		const createScene = (isParallelBlocked) => {
			const canvas = Object.assign(document.createElement("canvas"), { width: width, height: height });
			const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
			if (isParallelBlocked) {
				const originalGetExtension = gl.getExtension.bind(gl);
				gl.getExtension = (name) => {
					return name === "KHR_parallel_shader_compile" ? null : originalGetExtension(name);
				};
			}
			const counts = { link: 0 };
			const linkedPairSet = new Set();
			const originalLinkProgram = gl.linkProgram.bind(gl);
			gl.linkProgram = (program) => {
				counts.link += 1;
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
			const postProcess = new ToonPostProcess(gl, width, height, { depthBits: 24 });
			postProcess.setBloom(true, 0.6, 0.5, 1.2);
			postProcess.setBloomResolutionScale(0.25);
			postProcess.setGlare({ isEnabled: true, strength: 0.5 });
			postProcess.setFxaa(true, 0.5);
			postProcess.setToneMapping(ToonToneMapping.neutral);
			const colorLookup = readCubeColorLookup("LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n0.9 0.95 1\n");
			postProcess.setColorLookup(postProcess.createColorLookupTexture(colorLookup), 0.5);
			postProcess.setAmbientOcclusion(true, 0.5, 0.5, 0.5);
			postProcess.setDepthRim({ isEnabled: true });
			postProcess.setScreenReflection({ isEnabled: true });
			const renderer = new ToonRenderer(gl);
			renderer.setHdrOutput(postProcess.getUseFloatColor());
			renderer.setFeatureQualityMask(ToonRenderer.readFeatureQualityMask(["normalMap", "specular", "rim"]));
			const outline = new ToonScreenOutline(gl);
			outline.setWidth(2);
			outline.setHdrOutput(postProcess.getUseFloatColor());
			const builder = new MeshBuilder();
			builder.addPart(createSphereGeometry(0.5, 16, 10), Matrix4.createIdentity(), "#c8b090");
			const sphereMesh = renderer.createMesh(builder.readArrays());
			const boxBuilder = new MeshBuilder();
			boxBuilder.addPart(createBoxGeometry(4, 0.2, 4), Matrix4.createTranslation(0, -0.6, 0), "#a0a8b0", { hasOutline: false });
			const floorMesh = renderer.createMesh(boxBuilder.readArrays());
			const material = renderer.createMaterial({ name: "tint", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.baseColor *= vec3(1.1, 0.9, 0.8); }" });
			const rimLightSet = renderer.createLightSet();
			rimLightSet.setRimLight([0.6, 0.65, 0.8], 2.5, 0, 1);
			const queue = new ToonDrawQueue();
			queue.setScreenOutline(outline);
			queue.setPostProcess(postProcess);
			queue.addMesh(floorMesh, Matrix4.createIdentity(), { lineId: 1, hasScreenOutline: false, castsShadow: false });
			queue.addMesh(sphereMesh, Matrix4.createTranslation(-1, 0, 0), { lineId: 2, castsShadow: false });
			queue.addMesh(sphereMesh, Matrix4.createTranslation(0, 0, 0), { lineId: 3, castsShadow: false, lightSet: rimLightSet });
			queue.addMesh(sphereMesh, Matrix4.createTranslation(1, 0, 0), { lineId: 4, castsShadow: false, receivesShadow: false, material: material });
			const skinnedRenderer = new SkinnedModelRenderer(gl);
			skinnedRenderer.setShadowFilter(ShadowFilter.hard);
			const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 2.2, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
			const projectionMatrix = Matrix4.createPerspective(0.8, width / height, 0.1, 40);
			return { gl, counts, linkedPairSet, postProcess, renderer, outline, queue, skinnedRenderer, viewMatrix, projectionMatrix };
		};
		// 한 프레임 그리기. (후처리 시작, 그리기 줄, 후처리 끝, 스키닝 렌더러의 본 패스를 거르기 hard 와 PCSS 로 꺼냄)
		const drawFrame = (scene) => {
			const gl = scene.gl;
			scene.counts.link = 0;
			scene.postProcess.begin([0.1, 0.12, 0.16]);
			scene.queue.drawWithMatrices(scene.renderer, scene.viewMatrix, scene.projectionMatrix);
			scene.postProcess.end(null, [0, 0, width, height]);
			const postLinkCount = scene.counts.link;
			scene.skinnedRenderer.getActiveShaderProgram();
			scene.skinnedRenderer.setShadowFilter(ShadowFilter.pcss16);
			scene.skinnedRenderer.getActiveShaderProgram();
			scene.skinnedRenderer.setShadowFilter(ShadowFilter.hard);
			const pixels = new Uint8Array(width * height * 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			let hash = 2166136261;
			for (let index = 0; index < pixels.length; ++index) {
				hash = Math.imul(hash ^ pixels[index], 16777619) >>> 0;
			}
			return { sceneLinkCount: postLinkCount, linkCount: scene.counts.link, hash: hash, error: gl.getError() };
		};
		const runCase = async (isParallelBlocked) => {
			const plainScene = createScene(isParallelBlocked);
			const isParallel = plainScene.gl.getExtension("KHR_parallel_shader_compile") !== null;
			plainScene.renderer.setAsyncProgramBuild(false);
			const plain = drawFrame(plainScene);
			const plainSecond = drawFrame(plainScene);
			const scene = createScene(isParallelBlocked);
			scene.counts.link = 0;
			const group = new ShaderProgramPrewarmGroup();
			group.add(scene.renderer.prewarmDrawQueue(scene.queue)).add(scene.postProcess.prewarm()).add(scene.skinnedRenderer.prewarm([ShadowFilter.pcss16]));
			const startProgress = group.getProgress();
			const totalCount = group.getTotalCount();
			const progressList = [startProgress];
			let frameCount = 0;
			while (!group.update(4) && frameCount < 600) {
				progressList.push(group.getProgress());
				frameCount += 1;
				await nextFrame();
			}
			const prewarmLinkCount = scene.counts.link;
			const isReady = group.isReady();
			const finishedCount = group.getFinishedCount();
			const endProgress = group.getProgress();
			const warmed = drawFrame(scene);
			const isMonotonic = progressList.every((progress, index) => index === 0 || progress >= progressList[index - 1]);
			return { isParallel, plain, plainSecond, warmed, prewarmLinkCount, isReady, totalCount, finishedCount, startProgress, endProgress, frameCount, isMonotonic };
		};
		const parallelCase = await runCase(false);
		const blockedCase = await runCase(true);
		// 기능 변형(가): 품질 기능 덜기를 건 렌더러가 링크한 짝에 readProgramSources 의 짝이 있는지. (모서리 어둠을 켠 장면이라 몸은 모서리 어둠 몸)
		const sourceScene = createScene(true);
		sourceScene.renderer.setAsyncProgramBuild(false);
		drawFrame(sourceScene);
		const programRequests = sourceScene.queue.readProgramRequests(sourceScene.renderer);
		let missingCount = 0;
		let variantCount = 0;
		let qualityRemovedCount = 0;
		for (const request of programRequests.requests) {
			const sources = ToonRenderer.readProgramSources(request.material, request.instanceLayout, programRequests.isAmbientOcclusion, undefined, request.isMorphed, request.featureMask, request.lightFeatureMask, request.isShadowAlphaTested);
			const solidPair = sources[0].vertexShader + "\u0000" + sources[0].fragmentShader;
			variantCount += sources[0].fragmentShader.includes("#define TOON_NO_") ? 1 : 0;
			qualityRemovedCount += sources[0].fragmentShader.includes("#define TOON_NO_NORMAL_MAP") ? 1 : 0;
			if (!sourceScene.linkedPairSet.has(solidPair)) {
				missingCount += 1;
			}
		}
		return { parallelCase, blockedCase, requestCount: programRequests.requests.length, isAmbientOcclusion: programRequests.isAmbientOcclusion, missingCount, variantCount, qualityRemovedCount };
	});
}
finally {
	await browser.close();
	server.close();
}

for (const [name, caseResult] of [["병렬 확장", result.parallelCase], ["확장 막음", result.blockedCase]]) {
	console.log("  " + name + "(있음 " + caseResult.isParallel + "): 미리 짓기 없이 첫 프레임 링크 " + caseResult.plain.linkCount + ", 묶음이 링크한 것 " + caseResult.prewarmLinkCount + ", 칸 " + caseResult.finishedCount + "/" + caseResult.totalCount + ", 걸린 프레임 " + caseResult.frameCount + ", 진행률 " + caseResult.startProgress.toFixed(2) + " → " + caseResult.endProgress + ", 미리 짓기 뒤 첫 프레임 링크 " + caseResult.warmed.linkCount + "(장면 " + caseResult.warmed.sceneLinkCount + ")");
	check(caseResult.plain.linkCount > 0, name + ": 미리 짓기 없이는 첫 프레임에 프로그램을 링크함");
	check(caseResult.plainSecond.linkCount === 0, name + ": 미리 짓기 없이도 둘째 프레임은 링크하지 않음 (" + caseResult.plainSecond.linkCount + ")");
	check(caseResult.isReady && caseResult.endProgress === 1 && caseResult.finishedCount === caseResult.totalCount, name + ": 묶음이 다 지음");
	check(caseResult.totalCount > 0 && caseResult.isMonotonic, name + ": 맡긴 칸이 있고 진행률이 줄지 않음");
	check(caseResult.prewarmLinkCount > 0, name + ": 묶음이 프로그램을 지음");
	check(caseResult.warmed.linkCount === 0, name + ": 미리 짓기 뒤 첫 프레임에 링크 0 번 (" + caseResult.warmed.linkCount + ", 장면 " + caseResult.warmed.sceneLinkCount + ")");
	check(caseResult.warmed.hash === caseResult.plain.hash, name + ": 미리 지은 화면이 미리 짓기 없는 화면과 바이트까지 같음");
	check(caseResult.plain.error === 0 && caseResult.warmed.error === 0, name + ": GL 오류 없음");
}
console.log("  기능 변형(가): 요청 " + result.requestCount + ", 덜어 낸 변형 " + result.variantCount + ", 품질 덜기 든 것 " + result.qualityRemovedCount + ", 링크한 짝에 없는 것 " + result.missingCount);
check(result.isAmbientOcclusion === true && result.requestCount >= 2, "모서리 어둠을 켠 그리기 줄의 요청 (림 빛은 품질 덜기로 기본과 한 변형)");
check(result.variantCount > 0 && result.qualityRemovedCount > 0, "품질 기능 덜기를 건 변형이 요청에 있음");
check(result.missingCount === 0, "readProgramSources(기능 낱말) 가 렌더러가 링크한 몸과 바이트까지 같음 (" + result.missingCount + ")");
const scriptErrorList = errorMessageList.filter((message) => message.startsWith("pageerror") || message.includes("ToonRenderer") || message.includes("ToonPostProcess"));
check(scriptErrorList.length === 0, "스크립트 오류 없음: " + scriptErrorList.join(" | "));
console.log("장면 미리 짓기 묶음 크롬 시험 통과 (" + checkCount + " 검사)");

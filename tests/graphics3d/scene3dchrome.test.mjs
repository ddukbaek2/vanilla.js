//==============================================================================
// 3D 씬(Scene3D)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/scene3dchrome.test.mjs)
// - 1. 손으로 조립한 장면과 같음: 씬 파일로 지은 장면(Lit 바닥, 툰 공, 걷는 여우, 해 그림자, 점광 그림자, 후처리, 화면 바깥선, 절차 하늘)이 ToonRenderer 와 그리기 줄로 손수 지은 것과 바이트까지 같다.
//   후처리를 적지 않은 씬도 화면에 바로 그린 것과 같다.
// - 2. 왕복: 읽고 저장하고 다시 읽으면 화면이 바이트까지 같다. 돌리던 클립도 같은 자세로 이어진다. 고친 뒤에도 모르는 칸이 남는다.
// - 3. 상대 경로: 주소에서 읽은 씬의 모형("../")과 텍스처(공백, 한글, #)를 씬 파일의 주소에서 푼다.
// - 4. 빈 자리: 모형을 끼우면 바닥에 그 크기로 서고, 단위가 100 배 다른 모형도 화면이 같다. 비우면 처음 화면과 GPU 메모리로 돌아온다.
// - 5. 고치기: 칸을 지우면 처음 값의 화면으로 돌아온다. 없는 모형, 없는 텍스처는 거절되고 문서와 화면이 그대로다.
// - 6. 이어받은 재질: 툰과 Unlit 이 모형 파일의 바탕 그림을 쓴다. 드로어블을 숨기면 그림자까지 사라진다.
// - 7. 구운 것: 라이트맵 폴더와 라이트 프로브를 적은 방이 손으로 건 것과 같다. .hdr 환경 그림이 빛이 된다.
// - 8. 지우기: 엔진이 지은 텍스처, 버퍼, 렌더버퍼, 프레임버퍼, 버텍스 어레이, 프로그램이 하나도 남지 않는다. 읽는 도중에 지워도 남지 않는다.
// - 9. 컨텍스트 잃음: 잃은 동안 그리지 않고, 되살리면 잃기 전과 바이트까지 같은 화면으로 다시 짓는다.
// - 10. 노드 뷰: 엔진 씬의 ToonView3D 에 붙인 것이 캔버스에 바로 그린 것과 같고, 뷰의 카메라가 씬의 카메라를 따른다.
// - 11. 여럿 고치기: 한꺼번에 더하고 고친 화면이 하나씩 한 것과 같고, 하나라도 틀리거나 읽지 못하면 아무것도 바뀌지 않는다.
// - 12. 묶어 그리기: 같은 도형과 같은 모형이 하나씩 그린 것과 바이트까지 같은 화면을 몇 번 안 되는 그리기로 낸다. 클립을 돌리거나 모형을 꺼내 간 물체는 따로 그린다.
// - 13. 이름과 차례: 이름을 바꾸면 부모와 카메라와 재질이 따라 바뀌고 화면은 그대로다. 읽지 못해 되돌린 값도 새 이름이다. 차례를 바꾸면 문서의 차례가 바뀐다.
// - 14. 표시: 태그와 사용자 데이터를 적고 고치고 찾고 저장한다.
// - 15. 프리팹: 놓은 화면이 손으로 적은 것과 바이트까지 같다. 경로와 재질과 이름과 상자, 저장, 이름과 차례 바꾸기, 원본 다시 읽기, 고리와 틀린 파일.
// - 16. 지형: 씬 파일의 지형이 Terrain3D 로 손수 지은 것과 바이트까지 같다. 값과 그림과 재질을 고친 화면이 처음부터 그렇게 적은 것과 같다. 붓으로 고친 것, 높이 읽기, 상자, 부모의 회전, 프리팹의 경로, 저장, 컨텍스트 잃음, 틀린 파일, 남는 GPU 자원.
// - 17. VRM 의 툰 재질: isMtoonFollowed 를 켠 화면이 MtoonMaterialSet 으로 손수 그린 것과 같다. 끈 화면은 적지 않은 것과 같고, 적은 재질이 먼저다.
// - 18. 뿌리기: 씬 파일의 풀과 모형이 Foliage3D 로 손수 지은 것과 바이트까지 같다. 고친 화면이 처음부터 그렇게 적은 것과 같다. 게임 중에 심고 지운 것, 지형을 고친 뒤 붙이기, 모형과 도형 위에 심기, 이름 바꾸기, 프리팹, 저장, 컨텍스트 잃음, 틀린 파일.
// - 19. 물체에 단 빛과 달린 카메라와 반사 프로브: 부모를 따라간 화면이 월드 값으로 적은 것과 바이트까지 같다. 숨기기, 프리팹마다 하나씩, 이름 바꾸기, 빼기, 카메라 맞추기, 저장, 컨텍스트 잃음, 틀린 값.
// - 러스트 판(vanilla-engine) tests/scene3d.rs 가 같은 장면과 같은 기준이다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

// 저장소에 없는 주소로 내주는 파일. (상대 경로 시험의 씬과 텍스처)
const RELATIVE_SCENE = {
	kind: "scene3d", version: 1,
	cameras: [{ name: "main", eyePosition: [0, 60, 220], targetPosition: [0, 40, 0], farDistance: 2000 }],
	materials: [{ name: "pattern", type: "unlit", baseColorTexture: "textures/무늬 #1.png" }],
	objects: [{ name: "fox", model: "../models/./fox.glb" }, { name: "panel", mesh: { type: "plane", width: 200, depth: 200 }, material: "pattern" }],
};
const virtualFileTable = {
	"/virtual/scenes/room.scene3d.json": () => Buffer.from(JSON.stringify(RELATIVE_SCENE)),
	"/virtual/models/fox.glb": () => fs.readFileSync(path.join(repositoryPath, "examples/ancientmountain/assets/fox.glb")),
	"/virtual/scenes/textures/무늬 #1.png": () => fs.readFileSync(path.join(repositoryPath, "examples/assets/spritesheet.png")),
};

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>scene3d</title><body style=\"margin:0\"><canvas id=\"canvas\" width=\"320\" height=\"200\"></canvas></body>");
		return;
	}
	if (virtualFileTable[requestPath] !== undefined) {
		response.writeHead(200, { "Content-Type": "application/octet-stream" });
		response.end(virtualFileTable[requestPath]());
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
const address = "http://127.0.0.1:" + server.address().port + "/";

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });

//==============================================================================
// 페이지 하나에서 장면 돌리기. (페이지마다 새 캔버스, 콘솔 오류는 실패)
//==============================================================================
async function runInPage(callback) {
	const page = await browser.newPage();
	const pageErrorList = [];
	page.on("console", (message) => {
		// 컨텍스트를 일부러 잃는 시험이 있어 엔진이 그것을 알리는 글은 오류로 치지 않는다.
		if (message.type() === "error" && !message.text().startsWith("Failed to load resource") && !message.text().startsWith("Engine: WebGL2 context lost")) {
			pageErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await gotoPage(page, address);
	await page.evaluate(installHelpers);
	const result = await page.evaluate(callback);
	await page.close();
	checkEqual(pageErrorList.join("\n"), "", "페이지 오류");
	return result;
}

//==============================================================================
// 페이지의 도우미. (캔버스, 화소 읽기, 견주기, 씬 짓기)
//==============================================================================
async function installHelpers() {
	const vanilla = await import("/import.js");
	const canvas = document.getElementById("canvas");
	const gl = canvas.getContext("webgl2", { antialias: false, stencil: true, preserveDrawingBuffer: true });
	const readBytes = async (path) => new Uint8Array(await (await fetch(path)).arrayBuffer());
	const helpers = { vanilla, canvas, gl, readBytes };
	helpers.readFile = async (path) => {
		const response = await fetch("/" + path);
		if (!response.ok) {
			throw new Error("missing file " + path);
		}
		return new Uint8Array(await response.arrayBuffer());
	};
	helpers.readPixels = () => {
		const pixels = new Uint8Array(canvas.width * canvas.height * 4);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	helpers.countDifferences = (pixels, others) => {
		let count = 0;
		for (let index = 0; index < pixels.length; index += 4) {
			if (pixels[index] !== others[index] || pixels[index + 1] !== others[index + 1] || pixels[index + 2] !== others[index + 2] || pixels[index + 3] !== others[index + 3]) {
				count += 1;
			}
		}
		return count;
	};
	helpers.createScene = async (data, readFile = helpers.readFile) => {
		const scene = await vanilla.Scene3D.createFromFiles(gl, typeof data === "string" ? data : JSON.stringify(data), readFile);
		scene.getRenderer().setAsyncProgramBuild(false);
		return scene;
	};
	helpers.drawScene = (scene) => {
		scene.draw();
		return helpers.readPixels();
	};
	window.helpers = helpers;
}

try {
	//==============================================================================
	// 1. 손으로 조립한 장면과 같음.
	//==============================================================================
	const assembled = await runInPage(async () => {
		const { vanilla, canvas, gl, readBytes, readPixels, countDifferences, createScene, drawScene } = window.helpers;
		const { Camera3D, ColorSpace, DrawQueue3D, EnvironmentMap, LitMaterial, Matrix4, MeshBuilder, PostProcessStack, ProceduralSky, Quaternion, ScreenOutline, ShadowAtlas, ShadowFilter, ShadowMap, SkinnedModel, ToonMaterial, ToonRenderer, createBoxGeometry, createSphereGeometry } = vanilla;
		const rotation = Quaternion.createFromEuler(0, 0.7, 0);
		const pointLights = [{ position: [1.5, 1.6, 1], color: [1, 0.7, 0.4], intensity: 3, range: 6, castsShadow: true }];
		const colorSpace = ColorSpace.linear;
		const bloom = { isEnabled: true, strength: 0.4, thresholdStart: 0.8, thresholdEnd: 1.4 };
		const data = {
			kind: "scene3d", version: 1, colorSpace: "linear", activeCamera: "main",
			cameras: [{ name: "side" }, { name: "main", fieldOfView: 0.8, nearDistance: 0.1, farDistance: 50, eyePosition: [2.5, 2, 4], targetPosition: [0, 0.6, 0] }],
			light: { sunDirection: [-0.5, -1, -0.4], sunColor: [1, 0.95, 0.9], skyColor: [0.3, 0.35, 0.45], groundColor: [0.2, 0.18, 0.15], fillDirection: [0.8, -0.2, -0.5], fillColor: [0.1, 0.12, 0.2], pointLights: pointLights },
			environment: { sky: { zenithColor: [0.2, 0.3, 0.6] }, reflectionResolution: 32, isSkyVisible: true, exposure: 0.8, backgroundColor: [0.1, 0.2, 0.3] },
			shadow: { resolution: 512, filter: "pcss16", strength: 0.8, depthBias: 1.5, normalBias: 1, focusPosition: [0, 0.5, 0], extent: 4, nearDistance: 0.5, farDistance: 20, atlas: { resolution: 512, tileResolution: 128 } },
			toon: { shade: { step: 0.45, feather: 0.05, color: [0.5, 0.4, 0.6] }, rimLight: { color: [0.3, 0.3, 0.4], power: 4, feather: 0.4, lift: 0.1 } },
			postProcess: { sampleCount: 4, depthBits: 24, exposure: 1.1, toneMapping: "neutral", bloom: bloom, ambientOcclusion: { isEnabled: true, intensity: 0.6, radius: 0.3 }, vignetteStrength: 0.2, colorGrade: { saturation: 0.9, contrast: 1.05 }, fxaa: { isEnabled: true, sharpenStrength: 0.2 } },
			screenOutline: { color: [0.2, 0.05, 0.05, 1], width: 1.5, crease: { angle: 50, width: 1, opacity: 0.5 } },
			materials: [
				{ name: "floor", type: "lit", baseColorFactor: [0.4, 0.45, 0.4], roughnessFactor: 0.3, metallicFactor: 0.1 },
				{ name: "ball", type: "toon", tintColor: [0.9, 0.5, 0.3, 1], specularScale: 0.5, castsShadow: true },
			],
			objects: [
				{ name: "floor", mesh: { type: "box", width: 6, height: 0.2, depth: 6 }, position: [0, -0.1, 0], material: "floor", drawOptions: { hasScreenOutline: false } },
				{ name: "group", position: [0.9, 0, 0.3], rotation: [rotation.x, rotation.y, rotation.z, rotation.w] },
				{ name: "ball", parent: "group", mesh: { type: "sphere", radius: 0.4, widthSegments: 32, heightSegments: 20 }, position: [0.2, 0.4, 0], scale: [1, 1.2, 1], material: "ball", drawOptions: { rimScale: 0.5 } },
				{ name: "fox", model: "examples/ancientmountain/assets/fox.glb", position: [-0.7, 0, 0], scale: [0.012, 0.012, 0.012], animation: { clip: "Walk", time: 0.37 } },
			],
		};
		const scene = await createScene(data);
		const scenePixels = drawScene(scene);
		const secondPixels = drawScene(scene);
		const isAttached = scene.getPostProcess() !== null && scene.getShadowMap() !== null && scene.getScreenOutline() !== null;
		scene.destroy();

		// 같은 장면을 엔진 함수로 손수 짓는다.
		const renderer = new ToonRenderer(gl, { colorSpace: colorSpace });
		renderer.setAsyncProgramBuild(false);
		const lightSet = renderer.getLightSet();
		const lightEnvironment = lightSet.getLightEnvironment();
		lightEnvironment.setLight([-0.5, -1, -0.4], [1, 0.95, 0.9], [0.3, 0.35, 0.45], [0.2, 0.18, 0.15]);
		lightEnvironment.setFillLight([0.8, -0.2, -0.5], [0.1, 0.12, 0.2]);
		lightEnvironment.setPointLights(pointLights);
		const sky = new ProceduralSky();
		sky.setZenithColor([0.2, 0.3, 0.6]);
		const environmentMap = EnvironmentMap.createFromSky(gl, sky, { resolution: 32 });
		lightEnvironment.setEnvironmentMap(environmentMap);
		lightEnvironment.setEnvironmentExposure(0.8);
		lightEnvironment.setSkyVisible(true);
		const lightResponse = lightSet.getLightResponse();
		lightResponse.setShade({ step: 0.45, feather: 0.05, color: [0.5, 0.4, 0.6] });
		lightResponse.setRimLight([0.3, 0.3, 0.4], 4, 0.4);
		lightResponse.setRimLift(0.1);
		const createMesh = (geometry) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
			return renderer.createMesh(builder.readArrays());
		};
		const floorMesh = createMesh(createBoxGeometry(6, 0.2, 6));
		const ballMesh = createMesh(createSphereGeometry(0.4, 32, 20));
		const floorMaterial = new LitMaterial({ baseColorFactor: [0.4, 0.45, 0.4], roughnessFactor: 0.3, metallicFactor: 0.1 });
		const fox = await SkinnedModel.loadFromBytes(gl, (await readBytes("/examples/ancientmountain/assets/fox.glb")).buffer, null, colorSpace);
		fox.playAnimation("Walk", 0);
		fox.setAnimationTime(0.37);
		fox.update(0);
		const ballMatrix = Matrix4.createTranslation(0.9, 0, 0.3);
		ballMatrix.multiply(Matrix4.createRotationFromQuaternion(rotation));
		ballMatrix.translate(0.2, 0.4, 0);
		ballMatrix.scale(1, 1.2, 1);
		const foxMatrix = Matrix4.createTranslation(-0.7, 0, 0);
		foxMatrix.scale(0.012, 0.012, 0.012);
		const camera = new Camera3D();
		camera.setPerspective(0.8, 0.1, 50);
		camera.setAspectRatio(canvas.width / canvas.height);
		camera.lookAt([2.5, 2, 4], [0, 0.6, 0]);
		const shadowMap = new ShadowMap(gl, 512);
		shadowMap.setBias(1.5, 1);
		shadowMap.updateLightMatrix([0, 0.5, 0], [-0.5, -1, -0.4], 4, 0.5, 20);
		renderer.setShadowFilter(ShadowFilter.pcss16);
		renderer.setShadow(shadowMap, 0.8);
		const shadowAtlas = new ShadowAtlas(gl, 512, 128);
		shadowAtlas.updateLights(lightEnvironment.getPointLights());
		renderer.setLocalShadows(shadowAtlas, 1);
		const postProcess = new PostProcessStack(gl, canvas.width, canvas.height, { sampleCount: 4, depthBits: 24, colorSpace: colorSpace });
		postProcess.setExposure(1.1);
		postProcess.setToneMapping("neutral");
		postProcess.setBloom(true, 0.4, 0.8, 1.4);
		postProcess.setAmbientOcclusion(true, 0.6, 0.3);
		postProcess.setVignette(0.2);
		postProcess.setColorGrade(0.9, 1.05, [1, 1, 1], 0, [0, 0, 0], 0);
		postProcess.setFxaa(true, 0.2);
		const outline = new ScreenOutline(gl, { colorSpace: colorSpace });
		outline.setColor([0.2, 0.05, 0.05, 1]);
		outline.setWidth(1.5);
		outline.setCrease(50, 1, 0.5);
		outline.setHdrOutput(postProcess.getUseFloatColor());
		renderer.setHdrOutput(postProcess.getUseFloatColor());
		const queue = new DrawQueue3D();
		queue.setScreenOutline(outline);
		queue.setPostProcess(postProcess);
		queue.addMesh(floorMesh, Matrix4.createTranslation(0, -0.1, 0), { material: floorMaterial, hasScreenOutline: false });
		queue.addMesh(ballMesh, ballMatrix, { material: new ToonMaterial(), tintColor: [0.9, 0.5, 0.3, 1], specularScale: 0.5, rimScale: 0.5 });
		queue.addSkinnedModel(fox, foxMatrix);
		gl.viewport(0, 0, canvas.width, canvas.height);
		queue.drawShadows(renderer, shadowMap);
		queue.drawLocalShadows(renderer, shadowAtlas);
		postProcess.begin([0.1, 0.2, 0.3]);
		queue.draw(renderer, camera);
		postProcess.end(null, [0, 0, canvas.width, canvas.height]);
		const handPixels = readPixels();

		// 후처리를 적지 않은 씬. (감마, 화면에 바로)
		const plainScene = await createScene({
			kind: "scene3d", version: 1,
			cameras: [{ name: "main", isOrthographic: true, orthographicHeight: 3, eyePosition: [0, 1, 5], targetPosition: [0, 0.5, 0] }],
			environment: { backgroundColor: [0.25, 0.5, 0.75] },
			materials: [{ name: "ball", type: "toon", tintColor: [0.9, 0.5, 0.3, 1] }],
			objects: [{ name: "ball", mesh: { type: "sphere", radius: 0.6, outlineWidth: 0.03 }, material: "ball" }],
		});
		const plainScenePixels = drawScene(plainScene);
		plainScene.destroy();
		const plainRenderer = new ToonRenderer(gl);
		plainRenderer.setAsyncProgramBuild(false);
		const plainBuilder = new MeshBuilder();
		plainBuilder.addPart(createSphereGeometry(0.6, 48, 32), Matrix4.createIdentity(), "#ffffff", { outlineWidth: 0.03 });
		const plainMesh = plainRenderer.createMesh(plainBuilder.readArrays());
		const plainCamera = new Camera3D();
		plainCamera.setOrthographic(3, 0.1, 1000);
		plainCamera.setAspectRatio(canvas.width / canvas.height);
		plainCamera.lookAt([0, 1, 5], [0, 0.5, 0]);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.clearColor(...[0.25, 0.5, 0.75].map((value) => Math.pow(value, 1 / 2.2)), 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		const plainQueue = new DrawQueue3D();
		plainQueue.addMesh(plainMesh, Matrix4.createIdentity(), { material: new ToonMaterial(), tintColor: [0.9, 0.5, 0.3, 1] });
		plainQueue.draw(plainRenderer, plainCamera);
		return {
			handDifference: countDifferences(scenePixels, handPixels), repeatDifference: countDifferences(scenePixels, secondPixels), plainDifference: countDifferences(plainScenePixels, readPixels()),
			colorCount: new Set(Array.from({ length: scenePixels.length / 4 }, (value, index) => scenePixels[index * 4] * 65536 + scenePixels[index * 4 + 1] * 256 + scenePixels[index * 4 + 2])).size, isAttached: isAttached, error: gl.getError(),
		};
	});
	check(assembled.isAttached, "후처리, 그림자 판, 바깥선을 지었다");
	check(assembled.colorCount > 500, "빈 화면이 아니다: 색 " + assembled.colorCount);
	checkEqual(assembled.handDifference, 0, "손으로 조립한 장면과 다른 화소");
	checkEqual(assembled.repeatDifference, 0, "두 번 그린 화면의 다른 화소");
	checkEqual(assembled.plainDifference, 0, "후처리 없는 씬과 바로 그린 장면의 다른 화소");
	checkEqual(assembled.error, 0, "GL 오류");

	//==============================================================================
	// 2. 왕복, 3. 상대 경로.
	//==============================================================================
	const roundTrip = await runInPage(async () => {
		const { vanilla, gl, countDifferences, createScene, drawScene, readBytes } = window.helpers;
		const { Scene3D, SceneSection3D } = vanilla;
		const sceneText = new TextDecoder().decode(await readBytes("/tools/sceneviewer/scenes/toon.scene3d.json"));
		const data = JSON.parse(sceneText);
		data.futureHeader = { list: [1, 2], tag: "kept" };
		data.objects[1].futureTag = "slot";
		data.postProcess.bloom.futureKnob = 3;
		data.objects[1].model = "examples/ancientmountain/assets/fox.glb";
		data.objects[1].animation = { clip: "Run", timeScale: 1.5 };
		const scene = await createScene(data);
		scene.update(0.2);
		scene.update(0.13);
		const pixels = drawScene(scene);
		const text = scene.toJsonText();
		const copy = await createScene(text);
		const copyPixels = drawScene(copy);
		const copyText = copy.toJsonText();
		scene.update(0.1);
		copy.update(0.1);
		const movedDifference = countDifferences(drawScene(scene), drawScene(copy));
		const untouched = await createScene(sceneText);
		const untouchedText = untouched.toJsonText();
		untouched.destroy();
		copy.setSettings(SceneSection3D.postProcess, { bloom: { strength: 0.35 } });
		copy.findObject("model").setSettings({ position: [0.1, 0, 0] });
		const changedData = JSON.parse(copy.toJsonText());
		scene.destroy();
		copy.destroy();

		// 상대 경로.
		const relativeScene = await Scene3D.loadFromUrl(gl, "virtual/scenes/room.scene3d.json");
		relativeScene.getRenderer().setAsyncProgramBuild(false);
		const relativePixels = drawScene(relativeScene);
		const hasModel = relativeScene.findObject("fox").getModel() !== null;
		relativeScene.findObject("fox").setSettings({ isVisible: false });
		const hiddenDifference = countDifferences(relativePixels, drawScene(relativeScene));
		relativeScene.destroy();
		return {
			difference: countDifferences(pixels, copyPixels), movedDifference: movedDifference, isSameText: text === copyText, isUntouchedText: untouchedText === sceneText, time: JSON.parse(text).objects[1].animation.time,
			futureHeader: JSON.stringify(changedData.futureHeader), futureTag: changedData.objects[1].futureTag, futureKnob: changedData.postProcess.bloom.futureKnob, strength: changedData.postProcess.bloom.strength, threshold: changedData.postProcess.bloom.thresholdStart,
			hasModel: hasModel, hiddenDifference: hiddenDifference, error: gl.getError(),
		};
	});
	checkEqual(roundTrip.difference, 0, "저장하고 다시 읽은 화면의 다른 화소");
	checkEqual(roundTrip.movedDifference, 0, "이어 돌린 화면의 다른 화소");
	check(roundTrip.isSameText, "다시 읽어 저장한 글이 같다");
	check(roundTrip.isUntouchedText, "고치지 않은 씬 파일은 저장해도 바이트까지 그대로");
	checkNear(roundTrip.time, 0.33 * 1.5, 1e-9, "클립의 시각");
	checkEqual(roundTrip.futureHeader, `{"list":[1,2],"tag":"kept"}`, "모르는 칸 (맨 위)");
	checkEqual(roundTrip.futureTag, "slot", "모르는 칸 (물체)");
	checkEqual(roundTrip.futureKnob, 3, "모르는 칸 (블룸)");
	checkEqual(roundTrip.strength, 0.35, "고친 칸");
	checkEqual(roundTrip.threshold, 1, "고치지 않은 칸");
	check(roundTrip.hasModel && roundTrip.hiddenDifference > 500, "상대 경로로 읽은 모형: 다른 화소 " + roundTrip.hiddenDifference);
	checkEqual(roundTrip.error, 0, "GL 오류");

	//==============================================================================
	// 4. 빈 자리, 5. 고치기, 6. 이어받은 재질.
	//==============================================================================
	const edited = await runInPage(async () => {
		const { vanilla, gl, countDifferences, createScene, drawScene, readBytes } = window.helpers;
		const { GpuMemoryTracker, SceneSection3D } = vanilla;
		const tracker = GpuMemoryTracker.attach(gl);
		const readMemory = () => JSON.stringify(tracker.readUsage().kindTable);
		const sceneText = new TextDecoder().decode(await readBytes("/tools/sceneviewer/scenes/toon.scene3d.json"));
		const scene = await createScene(sceneText);
		const slot = scene.findSlot();
		const emptyPixels = drawScene(scene);
		const foxBytes = await readBytes("/examples/ancientmountain/assets/fox.glb");
		await slot.setModel("fox.glb", foxBytes);
		const foxPixels = drawScene(scene);
		const bounds = slot.getBounds();
		await slot.setModel(null);
		drawScene(scene);
		const emptyMemory = readMemory();
		await slot.setModel("fox.glb", foxBytes);
		const foxMemory = readMemory();
		const secondFoxPixels = drawScene(scene);

		// 단위가 다른 같은 모형. (뿌리 노드의 배율을 100 분의 1 로)
		const chunks = vanilla.SkinnedModel.readGlbChunks(foxBytes.slice().buffer);
		const rootIndex = chunks.json.nodes.length;
		chunks.json.nodes.push({ name: "unit", scale: [0.0078125, 0.0078125, 0.0078125], children: chunks.json.scenes[0].nodes.slice() });
		chunks.json.scenes[0].nodes = [rootIndex];
		const jsonBytes = new TextEncoder().encode(JSON.stringify(chunks.json));
		const jsonLength = Math.ceil(jsonBytes.length / 4) * 4;
		const smallBytes = new Uint8Array(12 + 8 + jsonLength + 8 + chunks.binaryBuffer.byteLength).fill(0x20);
		const smallView = new DataView(smallBytes.buffer);
		[0x46546c67, 2, smallBytes.length, jsonLength, 0x4e4f534a].forEach((value, index) => smallView.setUint32(index * 4, value, true));
		smallBytes.set(jsonBytes, 20);
		smallView.setUint32(20 + jsonLength, chunks.binaryBuffer.byteLength, true);
		smallView.setUint32(24 + jsonLength, 0x004e4942, true);
		smallBytes.set(new Uint8Array(chunks.binaryBuffer), 28 + jsonLength);
		await slot.setModel("smallfox.glb", smallBytes);
		const smallPixels = drawScene(scene);
		let largestSmallStep = 0;
		let smallStepCount = 0;
		for (let index = 0; index < smallPixels.length; ++index) {
			const step = Math.abs(smallPixels[index] - foxPixels[index]);
			largestSmallStep = Math.max(largestSmallStep, step);
			smallStepCount += step > 8 ? 1 : 0;
		}

		// 같은 이름의 다른 파일, 같은 이름의 깨진 파일.
		await slot.setModel("smallfox.glb", await readBytes("/examples/ancientmountain/assets/mannequin_female.glb"));
		const sameNameDifference = countDifferences(smallPixels, drawScene(scene));
		await slot.setModel("smallfox.glb", smallBytes);
		const brokenText = await slot.setModel("smallfox.glb", new Uint8Array(40)).then(() => "no error", (error) => error.message);
		const brokenDifference = countDifferences(smallPixels, drawScene(scene));

		// 읽지 못하는 모형과 텍스처.
		await slot.setModel("fox.glb", foxBytes);
		const textBefore = scene.toJsonText();
		const pixelsBefore = drawScene(scene);
		const errorTextList = [];
		for (const change of [() => slot.setModel("missing.glb"), () => slot.setModel("broken.glb", new Uint8Array([1, 2, 3, 4])), () => scene.setMaterialSettings("character", { baseColorTexture: "missing.png" }), () => scene.setSettings(SceneSection3D.environment, { file: "missing.hdr" }), () => scene.addObject({ name: "extra", model: "missing.glb" })]) {
			await change().then(() => errorTextList.push("no error"), (error) => errorTextList.push(error.message));
		}
		const isTextKept = scene.toJsonText() === textBefore;
		const failureDifference = countDifferences(pixelsBefore, drawScene(scene));

		// 칸을 지우면 처음 화면.
		scene.setSettings(SceneSection3D.postProcess, { vignetteStrength: 0.8, glare: { isEnabled: true, strength: 2 } });
		scene.setSettings(SceneSection3D.toon, { backlight: { color: [2, 2, 2] } });
		scene.setSettings(SceneSection3D.screenOutline, { width: 6 });
		scene.setSettings(SceneSection3D.shadow, { extent: 0.5 });
		scene.setSettings(SceneSection3D.light, { sunColor: [3, 1, 1] });
		const changedDifference = countDifferences(pixelsBefore, drawScene(scene));
		scene.setSettings(SceneSection3D.postProcess, { vignetteStrength: null, glare: null });
		scene.setSettings(SceneSection3D.toon, { backlight: null });
		scene.setSettings(SceneSection3D.screenOutline, { width: 2 });
		scene.setSettings(SceneSection3D.shadow, { extent: null });
		scene.setSettings(SceneSection3D.light, { sunColor: [0.78, 0.75, 0.72] });
		const restoredDifference = countDifferences(pixelsBefore, drawScene(scene));

		// 이어받은 재질. (툰과 Unlit 의 화면에 여우의 주황이 있다)
		const countOrange = (pixels) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				count += pixels[index] > 150 && pixels[index + 2] < 90 && pixels[index] > pixels[index + 1] + 40 ? 1 : 0;
			}
			return count;
		};
		const toonOrange = countOrange(drawScene(scene));
		await scene.setMaterialSettings("character", { type: "unlit" });
		const unlitOrange = countOrange(drawScene(scene));
		await scene.setMaterialSettings("character", { isMaterialFollowed: false });
		const whiteOrange = countOrange(drawScene(scene));
		await scene.setMaterialSettings("character", { type: "toon", isMaterialFollowed: true });
		const backDifference = countDifferences(pixelsBefore, drawScene(scene));
		await slot.setSettings({ isVisible: false });
		const invisiblePixels = drawScene(scene);
		await slot.setSettings({ isVisible: null, drawableMaterials: [{ drawable: 0, isVisible: false }] });
		const hiddenDifference = countDifferences(invisiblePixels, drawScene(scene));

		// 물체 더하고 빼기.
		await slot.setSettings({ drawableMaterials: null });
		const box = await scene.addObject({ name: "box", mesh: { type: "roundedBox" }, position: [0.8, 0.5, 0] });
		await scene.addObject({ name: "hat", parent: "box", mesh: { type: "torus" }, position: [0, 0.6, 0] });
		const addedDifference = countDifferences(pixelsBefore, drawScene(scene));
		scene.removeObject("box");
		const removedDifference = countDifferences(pixelsBefore, drawScene(scene));
		const nameText = scene.getObjectNameList().join(",");
		const duplicateText = (() => {
			try {
				scene.addObject({ name: "model" });
				return "";
			}
			catch (error) {
				return error.message;
			}
		})();
		scene.destroy();
		return {
			foxDifference: countDifferences(emptyPixels, foxPixels), sameFoxDifference: countDifferences(foxPixels, secondFoxPixels), bounds: bounds, emptyMemory: emptyMemory, foxMemory: foxMemory, largestSmallStep: largestSmallStep, smallStepCount: smallStepCount, sameNameDifference: sameNameDifference, brokenText: brokenText, brokenDifference: brokenDifference,
			errorTextList: errorTextList, isTextKept: isTextKept, failureDifference: failureDifference, changedDifference: changedDifference, restoredDifference: restoredDifference, toonOrange: toonOrange, unlitOrange: unlitOrange, whiteOrange: whiteOrange,
			backDifference: backDifference, hiddenDifference: hiddenDifference, addedDifference: addedDifference, removedDifference: removedDifference, nameText: nameText, duplicateText: duplicateText, isBoxObject: box.getName() === "box", error: gl.getError(),
		};
	});
	check(edited.foxDifference > 2000, "모형을 끼운 화면: 다른 화소 " + edited.foxDifference);
	checkEqual(edited.sameFoxDifference, 0, "비웠다 다시 끼운 화면의 다른 화소");
	checkNear(edited.bounds.minimum[1], 0, 1e-6, "바닥에 선다");
	checkNear(Math.max(...edited.bounds.maximum.map((value, axis) => value - edited.bounds.minimum[axis])), 1.8, 1e-5, "가장 긴 변이 fit 의 크기");

	// 카메라의 fit 은 클립이 도는 동안 뻗는 자리까지 담는다. (세로로 긴 화면에서 고개를 옆으로 돌리는 클립)
	const motionFit = await runInPage(async () => {
		const { vanilla, createScene } = window.helpers;
		const viewRect = vanilla.Rect.create(0, 0, 60, 180);
		const viewport = [0, 0, 60, 180];
		const readFit = async (animation) => {
			const scene = await createScene({
				kind: "scene3d", version: 1, cameras: [{ name: "main", eyePosition: [0, 1, 5], targetPosition: [0, 0.5, 0], fit: { object: "fox", margin: 1 } }],
				objects: [{ name: "fox", model: "examples/ancientmountain/assets/fox.glb", scale: [0.012, 0.012, 0.012], ...(animation !== null ? { animation: animation } : {}) }],
			});
			scene.draw(null, viewport);
			const bounds = scene.getBounds();
			const sideList = [];
			for (const x of [bounds.minimum[0], bounds.maximum[0]]) {
				for (const y of [bounds.minimum[1], bounds.maximum[1]]) {
					for (const z of [bounds.minimum[2], bounds.maximum[2]]) {
						sideList.push(scene.getCamera().projectToView(x, y, z, viewRect).x);
					}
				}
			}
			scene.destroy();
			return { width: bounds.maximum[0] - bounds.minimum[0], left: Math.min(...sideList), right: Math.max(...sideList) };
		};
		return { rest: await readFit(null), survey: await readFit({ clip: "Survey" }) };
	});
	check(motionFit.survey.width > motionFit.rest.width * 1.2, "고개를 돌리는 클립의 경계가 기본 자세보다 넓다", JSON.stringify(motionFit));
	check(motionFit.survey.left > -0.01 && motionFit.survey.right < 60.01, "세로 화면에서 클립의 경계가 화면 안에 든다", JSON.stringify(motionFit));

	// 되풀이를 끈 클립은 끝 자세로 멈추고, 적지 않은 것은 되감아 돈다.
	const loop = await runInPage(async () => {
		const { createScene } = window.helpers;
		const scene = await createScene({
			kind: "scene3d", version: 1, objects: [
				{ name: "once", model: "examples/ancientmountain/assets/fox.glb", animation: { clip: "Run", isLoop: false } },
				{ name: "looped", model: "examples/ancientmountain/assets/fox.glb", animation: { clip: "Run" }, position: [200, 0, 0] },
				{ name: "backward", model: "examples/ancientmountain/assets/fox.glb", animation: { clip: "Run", isLoop: false, timeScale: -1, time: 0.3 }, position: [400, 0, 0] },
			],
		});
		const [once, looped, backward] = ["once", "looped", "backward"].map((name) => scene.findObject(name));
		const duration = once.getModel().getAnimationList().find((clip) => clip.name === "Run").duration;
		const readPose = (object) => {
			scene.draw();
			object.getModel().setAnimationTime(object.getAnimationTime());
			object.getModel().update(0);
			return [...object.getModel().getSkinList()[0].jointMatrixArray].map((value) => value.toFixed(3)).join(" ");
		};
		scene.update(duration + 0.2);
		const result = { duration: duration, onceTime: once.getAnimationTime(), loopedTime: looped.getAnimationTime(), backwardTime: backward.getAnimationTime(), oncePose: readPose(once) };
		scene.update(0.1);
		result.laterPose = readPose(once);
		await once.setSettings({ animation: { time: duration } });
		result.endPose = readPose(once);
		await once.setSettings({ animation: { time: null } });
		result.againTime = once.getAnimationTime();
		scene.update(0.1);
		result.replayedPose = readPose(once);
		await once.setSettings({ animation: { isLoop: null } });
		scene.update(duration);
		result.unboundTime = once.getAnimationTime();
		scene.destroy();
		return result;
	});
	check(loop.onceTime === loop.duration && loop.oncePose === loop.laterPose && loop.oncePose === loop.endPose, "되풀이를 끈 클립은 끝 자세로 멈춘다", JSON.stringify({ ...loop, oncePose: "", laterPose: "", endPose: "", replayedPose: "" }));
	check(Math.abs(loop.loopedTime - loop.duration - 0.2) < 1e-6 && loop.backwardTime === 0 && loop.againTime === 0 && loop.replayedPose !== loop.oncePose && loop.unboundTime > loop.duration, "적지 않으면 되감아 돌고, 거꾸로 도는 것은 처음에서 멈추고, 시각을 비우면 다시 돈다");

	// 파일에 적은 효과는 낮은 품질 단계가 끄지 않고, 밝은 자리(litArea)는 씬 깊이를 두고 그린다.
	const stated = await runInPage(async () => {
		const { vanilla, createScene, drawScene, countDifferences } = window.helpers;
		const { QualityItem, SceneSection3D } = vanilla;
		const createData = (postProcess) => ({
			kind: "scene3d", version: 1, cameras: [{ name: "main", eyePosition: [0, 1.2, 4], targetPosition: [0, 0.4, 0] }], postProcess: { depthBits: 24, brightness: 0.3, ...postProcess },
			objects: [{ name: "floor", mesh: { type: "plane", width: 8, depth: 8 } }, { name: "box", mesh: { type: "box" }, position: [0, 0.5, 0] }],
		});
		const readFollowing = (scene) => [QualityItem.depthRim, QualityItem.screenSpaceReflection].map((item) => scene.getPostProcess().isQualityFollowing(item)).join(",");
		const scene = await createScene(createData({}));
		const plainPixels = drawScene(scene);
		const plainFollowing = readFollowing(scene);
		await scene.setSettings(SceneSection3D.postProcess, { depthRim: { isEnabled: true }, screenReflection: { isEnabled: true } });
		drawScene(scene);
		const statedFollowing = readFollowing(scene);
		await scene.setSettings(SceneSection3D.postProcess, { depthRim: null, screenReflection: null });
		const clearedDifference = countDifferences(plainPixels, drawScene(scene));
		const clearedFollowing = readFollowing(scene);
		const litArea = { center: [0, 0, 0], innerRadius: 0.5, outerRadius: 1.2 };
		await scene.setSettings(SceneSection3D.postProcess, { litArea: litArea });
		const changedPixels = drawScene(scene);
		const litScene = await createScene(createData({ litArea: litArea }));
		const litPixels = drawScene(litScene);
		litScene.destroy();
		scene.destroy();
		return { plainFollowing: plainFollowing, statedFollowing: statedFollowing, clearedFollowing: clearedFollowing, clearedDifference: clearedDifference, litDifference: countDifferences(plainPixels, litPixels), changedDifference: countDifferences(changedPixels, litPixels) };
	});
	check(stated.plainFollowing === "true,true" && stated.statedFollowing === "false,false" && stated.clearedFollowing === "true,true", "적은 효과만 품질 단계를 따르지 않는다", JSON.stringify(stated));
	check(stated.clearedDifference === 0, "적었던 효과를 지우면 처음 화면", JSON.stringify(stated));
	check(stated.litDifference > 1000 && stated.changedDifference === 0, "밝은 자리가 화면에 걸리고, 뒤에 더해도 같은 화면", JSON.stringify(stated));
	check(edited.emptyMemory !== edited.foxMemory, "모형은 GPU 메모리를 쓴다");
	check(edited.smallStepCount < 150, `단위가 다른 모형의 화면: 8 넘게 다른 값 ${edited.smallStepCount} 개 (가장 큰 차이 ${edited.largestSmallStep})`);
	check(edited.sameNameDifference > 1000, "같은 이름의 다른 파일로 갈아 끼운다: 다른 화소 " + edited.sameNameDifference);
	check(edited.brokenText.includes("smallfox.glb"), "깨진 파일의 오류: " + edited.brokenText);
	checkEqual(edited.brokenDifference, 0, "깨진 파일이면 앞의 모형 그대로");
	check(edited.errorTextList[0].includes("missing.glb") && edited.errorTextList[1].includes("broken.glb") && edited.errorTextList[2].includes("missing.png") && edited.errorTextList[3].includes("missing.hdr") && edited.errorTextList[4].includes("missing.glb"), "읽지 못한 파일의 오류: " + edited.errorTextList.join(" / "));
	check(edited.isTextKept, "읽지 못하면 문서가 그대로");
	checkEqual(edited.failureDifference, 0, "읽지 못한 뒤 화면의 다른 화소");
	check(edited.changedDifference > 5000, "고친 화면: 다른 화소 " + edited.changedDifference);
	checkEqual(edited.restoredDifference, 0, "칸을 지운 화면의 다른 화소");
	check(edited.toonOrange > 300 && edited.unlitOrange > 300, `이어받은 바탕 그림의 화소: 툰 ${edited.toonOrange}, Unlit ${edited.unlitOrange}`);
	checkEqual(edited.whiteOrange, 0, "이어받지 않으면 바탕 그림이 없다");
	checkEqual(edited.backDifference, 0, "재질을 되돌린 화면의 다른 화소");
	checkEqual(edited.hiddenDifference, 0, "드로어블을 숨기면 그림자와 선도 없다");
	check(edited.addedDifference > 500 && edited.isBoxObject, "더한 물체: 다른 화소 " + edited.addedDifference);
	checkEqual(edited.removedDifference, 0, "딸린 것까지 뺀 화면의 다른 화소");
	checkEqual(edited.nameText, "ground,model", "남은 물체");
	check(edited.duplicateText.includes("겹친다"), "겹친 이름: " + edited.duplicateText);
	checkEqual(edited.error, 0, "GL 오류");

	//==============================================================================
	// 7. 구운 것과 환경 그림.
	//==============================================================================
	const baked = await runInPage(async () => {
		const { vanilla, canvas, gl, readPixels, countDifferences, createScene, drawScene, readBytes } = window.helpers;
		const { DrawQueue3D, LightmapBake, LitMaterial, Matrix4, MeshBuilder, SceneSection3D, ToonRenderer, Vector3, createBoxGeometry, createSphereGeometry } = vanilla;
		const folder = "tests/graphics3d/testdata/lightmaproom/";
		const room = JSON.parse(new TextDecoder().decode(await readBytes("/" + folder + "room.json")));
		const objects = room.objects.map((object) => {
			const isSphere = object.radius !== undefined;
			const size = isSphere ? null : object.maximum.map((value, axis) => value - object.minimum[axis]);
			return {
				name: object.name, position: isSphere ? object.center : object.maximum.map((value, axis) => (value + object.minimum[axis]) / 2), material: object.name,
				mesh: isSphere ? { type: "sphere", radius: object.radius } : { type: "box", width: size[0], height: size[1], depth: size[2] },
			};
		});
		const pointLights = room.lights.map((light) => ({ ...light, decay: 2, range: 0, bakeMode: "baked" }));
		const camera = room.camera;
		const scene = await createScene({
			kind: "scene3d", version: 1, colorSpace: "gamma", lightmap: folder + "lightmap.json",
			cameras: [{ name: "main", fieldOfView: camera.fieldOfView, nearDistance: camera.nearDistance, farDistance: camera.farDistance, eyePosition: camera.position, targetPosition: camera.target }],
			light: { sunColor: [0, 0, 0], skyColor: room.skyColor, groundColor: room.skyColor, pointLights: pointLights },
			materials: room.objects.map((object) => ({ name: object.name, baseColorFactor: object.color })), objects: objects,
		});
		const bakedPixels = drawScene(scene);
		// 구운 뒤에 프리팹으로 묶은 것. (lightmapNames 가 구울 때의 이름을 남긴다, 안의 프리팹과 이름 바꾸기까지)
		const roomData = JSON.parse(scene.toJsonText());
		const writePrefabFile = (list) => new TextEncoder().encode(JSON.stringify({ kind: "scene3d", version: 1, colorSpace: "gamma", materials: roomData.materials, objects: list }));
		const [firstObject, ...otherObjectList] = roomData.objects;
		const groupedDifferenceList = [];
		for (const lightmapNames of [Object.fromEntries([[`inner/${firstObject.name}`, firstObject.name], ...otherObjectList.map((object) => [object.name, object.name])]), undefined]) {
			const groupedScene = await createScene({ ...roomData, objects: [] });
			groupedScene.setFileBytes("inner.scene3d.json", writePrefabFile([firstObject]));
			groupedScene.setFileBytes("room.scene3d.json", writePrefabFile([{ name: "inner", prefab: "inner.scene3d.json" }, ...otherObjectList]));
			await groupedScene.addObject({ name: "room", prefab: "room.scene3d.json", ...(lightmapNames !== undefined ? { lightmapNames: lightmapNames } : {}) });
			groupedDifferenceList.push(countDifferences(bakedPixels, drawScene(groupedScene)));
			if (lightmapNames !== undefined) {
				groupedScene.renameObject("room", "hall");
				await groupedScene.reloadPrefab("room.scene3d.json");
				groupedDifferenceList.push(countDifferences(bakedPixels, drawScene(groupedScene)));
				await groupedScene.setObjectSettingsList([{ name: "hall", lightmapNames: null }]);
				groupedDifferenceList.push(countDifferences(bakedPixels, drawScene(groupedScene)));
			}
			groupedScene.destroy();
		}
		// 씬에서 구울 장면 짓기. (굽는 설정, 정적 물체를 부모에서 물려받기, 프리팹 안의 것, 라이트맵을 받지 않는 것)
		const readBakeData = (bakedScene) => JSON.parse(bakedScene.createLightBakeScene().toJsonText());
		await scene.setObjectSettingsList(roomData.objects.map((object) => ({ name: object.name, lightBaking: { isStatic: true } })));
		scene.setLightBakingSettings({ texelsPerUnit: 12, pointLightRadius: 0.1, lightProbes: { minimum: [-3, 0, -2], maximum: [3, 2, 2], spacing: 1 } });
		const roomBake = readBakeData(scene);
		const staticScene = await createScene({ kind: "scene3d", version: 1, materials: [{ name: "brick", baseColorTexture: { file: "textures/brick.png" }, baseColorFactor: [0.5, 0.25, 1] }], light: { sunColor: [1, 1, 1] }, objects: [
			{ name: "hall", lightBaking: { isStatic: true }, scale: [2, 2, 2] }, { name: "moving", parent: "hall", mesh: { type: "box" }, lightBaking: { isStatic: false } }, { name: "hidden", parent: "hall", mesh: { type: "box" }, isVisible: false },
			{ name: "probe", parent: "hall", model: "tests/graphics3d/testdata/outlinedepthprobe.glb", position: [1, 0, 0], lightBaking: { lightmapScale: 2 } }, { name: "fox", parent: "hall", model: "examples/ancientmountain/assets/fox.glb" }, { name: "free", mesh: { type: "box" } },
		] });
		staticScene.setFileBytes("part.scene3d.json", new TextEncoder().encode(JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "post", mesh: { type: "cylinder" }, position: [0, 3, 0] }] })));
		await staticScene.addObject({ name: "part", parent: "hall", prefab: "part.scene3d.json" });
		const staticBake = readBakeData(staticScene);
		await staticScene.setObjectSettingsList([{ name: "free", lightmapName: "probe", lightBaking: { isStatic: true } }]);
		let bakeError = "";
		try {
			staticScene.createLightBakeScene();
		}
		catch (error) {
			bakeError = error.code;
		}
		staticScene.destroy();
		const bakeResult = {
			roomNames: roomBake.objects.map((object) => object.name).join() === roomData.objects.map((object) => object.name).join(), roomSettings: JSON.stringify(roomBake.settings), roomLights: roomBake.lights.map((light) => `${light.kind} ${light.bakeMode} ${light.radius}`).join(),
			roomProbes: roomBake.lightProbes, roomColors: roomBake.objects.every((object, index) => roomBake.materials[object.material].baseColor.every((value, axis) => Math.abs(value - room.objects[index].color[axis]) < 1e-6)),
			staticText: staticBake.objects.map((object) => `${object.name}:${object.mesh}:${object.lightmapScale}:${object.receivesLightmap}`).join(" "), meshText: staticBake.meshes.map((mesh) => `${mesh.name}:${mesh.file ?? mesh.indices.length > 0}`).join(" "),
			postMatrix: staticBake.objects.find((object) => object.name === "part/post").matrix.slice(12, 15).join(), bakeError: bakeError,
		};
		await scene.setSettings(SceneSection3D.lightmap, null);
		const plainPixels = drawScene(scene);
		await scene.setSettings(SceneSection3D.lightProbes, folder + "lightprobes.json");
		const probePixels = drawScene(scene);
		scene.destroy();

		// 손으로 건 라이트맵.
		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false);
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		lightEnvironment.setLight(lightEnvironment.getSunDirection(), [0, 0, 0], room.skyColor, room.skyColor);
		lightEnvironment.setPointLights(pointLights);
		const bake = await LightmapBake.createFromFiles(gl, new TextDecoder().decode(await readBytes("/" + folder + "lightmap.json")), (fileName) => readBytes("/" + folder + fileName));
		lightEnvironment.setLightmaps(bake.getLightmaps());
		lightEnvironment.setLightProbes(bake.getLightProbes());
		const queue = new DrawQueue3D();
		objects.forEach((object, index) => {
			const builder = new MeshBuilder();
			builder.addPart(object.mesh.type === "sphere" ? createSphereGeometry(object.mesh.radius, 48, 32) : createBoxGeometry(object.mesh.width, object.mesh.height, object.mesh.depth), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
			queue.addMesh(renderer.createMesh(bake.readMeshArrays(object.name, builder.readArrays())), Matrix4.createTranslation(...object.position), { material: new LitMaterial({ baseColorFactor: room.objects[index].color }), ...bake.readDrawOptions(object.name) });
		});
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.clearColor(0, 0, 0, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(...camera.position), Vector3.create(...camera.target), Vector3.up()), Matrix4.createPerspective(camera.fieldOfView, canvas.width / canvas.height, camera.nearDistance, camera.farDistance));
		const handPixels = readPixels();

		// 위가 푸르고 아래가 어두운 .hdr 그림. (8 x 4, 눌러 담지 않은 RGBE)
		const header = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 4 +X 8\n");
		const hdrBytes = new Uint8Array(header.length + 8 * 4 * 4);
		hdrBytes.set(header);
		for (let index = 0; index < 32; ++index) {
			hdrBytes.set(index < 16 ? [32, 64, 255, 129] : [16, 16, 16, 126], header.length + index * 4);
		}
		const hdrScene = await createScene({
			kind: "scene3d", version: 1, cameras: [{ name: "main", eyePosition: [0, 0, 4], targetPosition: [0, 0, 0] }], light: { sunColor: [0, 0, 0], skyColor: [0, 0, 0], groundColor: [0, 0, 0] },
			objects: [{ name: "ball", mesh: { type: "sphere", radius: 1 } }],
		});
		const darkPixels = drawScene(hdrScene);
		hdrScene.setFileBytes("sky.hdr", hdrBytes);
		await hdrScene.setSettings(SceneSection3D.environment, { file: "sky.hdr", reflectionResolution: 32 });
		const litPixels = drawScene(hdrScene);
		// 반사 프로브. (온통 붉은 면 여섯을 비추는 금속 공, 크기를 바꿔도 다시 채운다, 면을 빼면 장면을 찍는다)
		const redBytes = hdrBytes.slice();
		for (let index = 0; index < 32; ++index) {
			redBytes.set([200, 4, 4, 129], header.length + index * 4);
		}
		const redHeader = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 4 +X 4\n");
		const redFace = new Uint8Array(redHeader.length + 64);
		redFace.set(redHeader);
		redFace.set(redBytes.subarray(header.length, header.length + 64), redHeader.length);
		hdrScene.setFileBytes("red.hdr", redFace);
		await hdrScene.setSettings(SceneSection3D.environment, { reflectionProbeResolution: 16 });
		await hdrScene.setMaterialSettings("chrome", { metallicFactor: 1, roughnessFactor: 0.2 });
		await hdrScene.findObject("ball").setSettings({ material: "chrome" });
		const probeBox = { position: [0, 0, 0], minimum: [-3, -3, -3], maximum: [3, 3, 3] };
		await hdrScene.setSettings(SceneSection3D.reflectionProbes, [{ ...probeBox, faceFiles: Array.from({ length: 6 }, () => "red.hdr") }]);
		const redPixels = drawScene(hdrScene);
		await hdrScene.setSettings(SceneSection3D.environment, { reflectionProbeResolution: 32 });
		const largeRedPixels = drawScene(hdrScene);
		await hdrScene.setSettings(SceneSection3D.reflectionProbes, [probeBox]);
		const capturedPixels = drawScene(hdrScene);
		const readPixel = (pixels, x, y) => Array.from(pixels.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 3));
		const center = [canvas.width / 2, canvas.height / 2];
		const result = { darkTop: readPixel(darkPixels, center[0], center[1] + 40), litTop: readPixel(litPixels, center[0], center[1] + 40), litBottom: readPixel(litPixels, center[0], center[1] - 40), redCenter: readPixel(redPixels, ...center), largeRedCenter: readPixel(largeRedPixels, ...center), capturedCenter: readPixel(capturedPixels, ...center) };
		hdrScene.destroy();
		return { groupedDifferences: groupedDifferenceList, bakeResult: bakeResult, ...result, bakedDifference: countDifferences(bakedPixels, handPixels), plainDifference: countDifferences(bakedPixels, plainPixels), probeDifference: countDifferences(plainPixels, probePixels), error: gl.getError() };
	});
	const { bakeResult } = baked;
	check(bakeResult.roomNames && bakeResult.roomColors, "구울 장면의 물체와 재질");
	checkEqual(bakeResult.roomSettings, '{"texelsPerUnit":12}', "굽는 설정");
	checkEqual(bakeResult.roomLights, "point baked 0.1,point baked 0.1", "구울 빛");
	checkEqual(JSON.stringify(bakeResult.roomProbes.spacing), "[1,1,1]", "구울 프로브");
	checkEqual(bakeResult.staticText, "probe:tests/graphics3d/testdata/outlinedepthprobe.glb:2:true fox:fox:1:false part/post:part/post:1:true", "정적 물체만 든다");
	checkEqual(bakeResult.meshText, "tests/graphics3d/testdata/outlinedepthprobe.glb:tests/graphics3d/testdata/outlinedepthprobe.glb fox:true part/post:true", "구울 모형");
	checkEqual(bakeResult.postMatrix, "0,6,0", "프리팹 안의 물체의 자리");
	checkEqual(bakeResult.bakeError, "lightmapNameRepeated", "구울 때의 이름이 겹친다");
	checkEqual(baked.groupedDifferences.slice(0, 2).join(), "0,0", "구운 것을 프리팹으로 묶은 화면의 다른 화소");
	check(baked.groupedDifferences.slice(2).every((difference) => difference > 500), "구울 때의 이름이 없으면 라이트맵이 걸리지 않는다: " + baked.groupedDifferences.join());
	checkEqual(baked.bakedDifference, 0, "손으로 건 라이트맵과 다른 화소");
	check(baked.plainDifference > 10000, "라이트맵을 뺀 화면: 다른 화소 " + baked.plainDifference);
	check(baked.probeDifference > 10000, "라이트 프로브를 건 화면: 다른 화소 " + baked.probeDifference);
	checkEqual(Math.max(...baked.darkTop), 0, "빛이 없는 공은 검다");
	check(baked.litTop[2] > 150 && baked.litTop[2] > baked.litTop[0] + 60, ".hdr 의 푸른 위쪽 빛: " + baked.litTop.join(", "));
	check(baked.litBottom[2] < baked.litTop[2] - 30, ".hdr 의 어두운 아래쪽: " + baked.litBottom.join(", "));
	for (const [name, color] of [["16", baked.redCenter], ["32", baked.largeRedCenter]]) {
		check(color[0] > 150 && color[1] < 80, `면의 파일로 채운 반사 프로브(${name}): ${color.join(", ")}`);
	}
	check(baked.capturedCenter[0] < 100, "찍은 반사 프로브에는 붉은 면이 없다: " + baked.capturedCenter.join(", "));
	checkEqual(baked.error, 0, "GL 오류");

	//==============================================================================
	// 8. 지우기, 9. 컨텍스트 잃음.
	//==============================================================================
	const released = await runInPage(async () => {
		const { vanilla, canvas, gl, countDifferences, createScene, drawScene, readBytes, readFile } = window.helpers;
		const { GpuMemoryTracker, Scene3D } = vanilla;
		const countTable = {};
		for (const kind of ["Texture", "Buffer", "Renderbuffer", "Framebuffer", "VertexArray", "Sampler", "Program"]) {
			const liveSet = new Set();
			countTable[kind] = liveSet;
			const create = gl["create" + kind].bind(gl);
			const remove = gl["delete" + kind].bind(gl);
			gl["create" + kind] = () => {
				const object = create();
				liveSet.add(object);
				return object;
			};
			gl["delete" + kind] = (object) => {
				liveSet.delete(object);
				remove(object);
			};
		}
		const readCounts = () => Object.entries(countTable).map(([kind, liveSet]) => kind + " " + liveSet.size).join(", ");
		const waitFrames = async () => {
			for (let index = 0; index < 30; ++index) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
			}
		};
		const tracker = GpuMemoryTracker.attach(gl);
		const createFullScene = async (name) => {
			const data = JSON.parse(new TextDecoder().decode(await readBytes("/tools/sceneviewer/scenes/" + name + ".scene3d.json")));
			data.light.pointLights = [{ position: [1, 2, 1], intensity: 2, range: 6, castsShadow: true }];
			data.reflectionProbes = [{ position: [0, 1, 0], minimum: [-2, 0, -2], maximum: [2, 2, 2] }];
			data.materials.push({ name: "textured", type: "lit", baseColorTexture: "examples/assets/spritesheet.png" });
			data.objects.push({ name: "panel", mesh: { type: "box" }, material: "textured", position: [1, 0.5, -1] });
			data.objects[data.objects.length - 2].model = "examples/ancientmountain/assets/fox.glb";
			data.objects[data.objects.length - 2].animation = { clip: "Survey", time: 1.2 };
			data.objects.push({ name: "field", position: [-20, -4, -12], terrain: { file: "tests/graphics3d/testdata/terraindata.bin", layers: [{ baseColorTexture: "examples/assets/spritesheet.png", normalTexture: "examples/assets/spritesheet.png" }], textureSize: 32, isTriplanar: name === "studio", materialType: name === "toon" ? "toon" : "lit" } });
			data.objects.push({ name: "meadow", foliage: { file: "tests/graphics3d/testdata/foliagedata.bin", types: [{ levels: [{ mesh: { type: "grassTuft" } }, { mesh: { type: "crossPlane" }, material: "textured" }] }, { levels: [{ model: "examples/ancientmountain/assets/fox.glb" }] }] } });
			data.objects.push({ name: "actor", position: [-1, 0, 0], model: "examples/toonshading/assets/VRM1_Constraint_Twist_Sample.vrm", isMtoonFollowed: true });
			return createScene(data);
		};
		const startCounts = readCounts();
		const leftList = [];
		for (const name of ["studio", "toon", "realistic"]) {
			const scene = await createFullScene(name);
			drawScene(scene);
			const usedBytes = tracker.readUsage().totalBytes - tracker.readUsage().canvasBytes;
			scene.destroy();
			scene.destroy();
			scene.draw();
			await waitFrames();
			const kindTable = tracker.readUsage().kindTable;
			leftList.push({ name: name, usedBytes: usedBytes, leftBytes: Object.values(kindTable).reduce((sum, usage) => sum + usage.bytes, 0), counts: readCounts() });
		}
		// 읽는 도중에 지우기. (모형을 읽는 사이)
		const interrupted = await createScene({ kind: "scene3d", version: 1, objects: [{ name: "slot", isSlot: true }] });
		const slowRead = interrupted.findSlot().setModel("examples/ancientmountain/assets/fox.glb");
		interrupted.destroy();
		let interruptedText = "settled";
		await slowRead.catch((error) => {
			interruptedText = error.message;
		});
		await waitFrames();
		const interruptedCounts = readCounts();
		// 꼴이 틀리거나 파일이 없어 지어지지 않은 씬.
		const failedText = await Scene3D.createFromFiles(gl, JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "fox", model: "missing.glb" }] }), readFile).then(() => "no error", (error) => error.message);
		await waitFrames();
		const failedCounts = readCounts();
		// 프리팹을 놓고, 원본을 갈고, 틀린 원본으로 되돌아온 씬.
		const writePrefab = (objects, picture) => new TextEncoder().encode(JSON.stringify({ kind: "scene3d", version: 1, materials: [{ name: "skin", baseColorTexture: picture }], objects: objects }));
		const prefabObjectList = [{ name: "box", mesh: { type: "box" }, material: "skin" }, { name: "fox", parent: "box", model: "../examples/ancientmountain/assets/fox.glb", scale: [0.01, 0.01, 0.01] }];
		const addPrefabs = async (prefabScene) => {
			prefabScene.setFileBytes("parts/pair.scene3d.json", writePrefab(prefabObjectList, "../examples/assets/spritesheet.png"));
			await prefabScene.addObjectList([{ name: "pair 1", prefab: "parts/pair.scene3d.json" }, { name: "pair 2", prefab: "parts/pair.scene3d.json", position: [1, 0, 0] }]);
			await prefabScene.reloadPrefab("parts/pair.scene3d.json", writePrefab(prefabObjectList.slice().reverse(), "../examples/assets/spritesheet.png"));
			await prefabScene.reloadPrefab("parts/pair.scene3d.json", writePrefab([...prefabObjectList, { name: "last", model: "missing.glb" }], "missing.png")).then(() => {
				throw new Error("the wrong prefab should be rejected");
			}, () => {});
		};
		const prefabScene = await createScene({ kind: "scene3d", version: 1, cameras: [{ name: "main", eyePosition: [0, 2, 6], targetPosition: [0, 0, 0] }] });
		await addPrefabs(prefabScene);
		drawScene(prefabScene);
		prefabScene.destroy();
		await waitFrames();
		const prefabCounts = readCounts();

		// 컨텍스트 잃음.
		const scene = await createFullScene("toon");
		await addPrefabs(scene);
		drawScene(scene);
		const pixels = drawScene(scene);
		const text = scene.toJsonText();
		const extension = gl.getExtension("WEBGL_lose_context");
		const lostPromise = new Promise((resolve) => canvas.addEventListener("webglcontextlost", resolve, { once: true }));
		extension.loseContext();
		await lostPromise;
		const isReadyWhileLost = scene.isReady();
		const lostReloadPromise = scene.reloadPrefab("parts/pair.scene3d.json", writePrefab([...prefabObjectList.slice().reverse(), { name: "fresh" }], "../examples/assets/spritesheet.png")); // 되살아난 뒤에 걸린다.
		scene.update(0);
		scene.draw();
		const restoredPromise = new Promise((resolve) => canvas.addEventListener("webglcontextrestored", resolve, { once: true }));
		await new Promise((resolve) => setTimeout(resolve, 50));
		extension.restoreContext();
		await restoredPromise;
		await scene.waitUntilReady();
		await lostReloadPromise;
		scene.getRenderer().setAsyncProgramBuild(false);
		drawScene(scene);
		const restoredPixels = drawScene(scene);
		const isReloaded = scene.findObject("pair 2/fresh") !== null && scene.findObject("pair 1/last") === null;
		const isTextKept = scene.toJsonText() === text;
		const lossError = gl.getError();
		scene.destroy();
		return {
			startCounts: startCounts, leftList: leftList, interruptedText: interruptedText, interruptedCounts: interruptedCounts, failedText: failedText, failedCounts: failedCounts, prefabCounts: prefabCounts, isReadyWhileLost: isReadyWhileLost, isReloaded: isReloaded, isReady: true,
			restoredDifference: countDifferences(pixels, restoredPixels), isTextKept: isTextKept, lossError: lossError, error: gl.getError(),
		};
	});
	for (const left of released.leftList) {
		check(left.usedBytes > 1000000, `${left.name} 이 쓴 GPU 메모리 ${left.usedBytes}`);
		checkEqual(left.leftBytes, 0, `${left.name} 을 지운 뒤의 GPU 메모리`);
		checkEqual(left.counts, released.startCounts, `${left.name} 을 지운 뒤 남은 GL 객체`);
	}
	checkEqual(released.prefabCounts, released.startCounts, "프리팹을 갈아 끼운 씬을 지운 뒤 남은 GL 객체");
	checkEqual(released.interruptedText, "settled", "읽는 도중에 지우면 조용히 끝난다");
	checkEqual(released.interruptedCounts, released.startCounts, "읽는 도중에 지운 뒤 남은 GL 객체");
	check(released.failedText.includes("missing.glb"), "없는 모형의 오류: " + released.failedText);
	checkEqual(released.failedCounts, released.startCounts, "지어지지 않은 씬이 남긴 GL 객체");
	check(!released.isReadyWhileLost, "잃은 동안은 준비되지 않았다");
	checkEqual(released.restoredDifference, 0, "되살린 화면의 다른 화소");
	check(released.isTextKept, "잃어도 문서가 그대로");
	check(released.isReloaded, "잃은 동안 다시 읽으라고 한 프리팹");
	checkEqual(released.lossError, 0, "되살린 뒤의 GL 오류");

	//==============================================================================
	// 10. 노드 뷰.
	//==============================================================================
	const attached = await runInPage(async () => {
		const { vanilla, readBytes } = window.helpers;
		const { Engine, EngineConfiguration, Rect, Scene, Scene3D, ToonView3D, Vector2, WorldNode, Pivot } = vanilla;
		document.getElementById("canvas").remove();
		const canvas = document.createElement("canvas");
		canvas.id = "engineCanvas";
		document.body.appendChild(canvas);
		const sceneText = new TextDecoder().decode(await readBytes("/tools/sceneviewer/scenes/toon.scene3d.json"));
		const foxBytes = await readBytes("/examples/ancientmountain/assets/fox.glb");
		const createToonScene = async (gl) => {
			const scene = await Scene3D.createFromFiles(gl, sceneText, null);
			scene.getRenderer().setAsyncProgramBuild(false);
			await scene.findSlot().setModel("fox.glb", foxBytes);
			return scene;
		};
		let toonScene = null;
		let view = null;
		class MainScene extends Scene {
			async load(engine) {
				await super.load(engine);
				toonScene = await createToonScene(engine.getGraphic().getWebGL2RenderingContext());
				const node = new WorldNode();
				node.setPivot(Pivot.topLeft);
				node.setContentSizeXY(160, 120);
				node.setLocalPosition(Vector2.create(40, 20));
				this.getRoot().addChild(node);
				view = node.addComponent(ToonView3D);
				toonScene.attachToView(view);
			}
		}
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.canvasId = "engineCanvas";
		engineConfiguration.referenceResolutionSize = Vector2.create(320, 200);
		const engine = new Engine(engineConfiguration);
		engine.run(new MainScene());
		for (let index = 0; index < 60 && (view === null || view.getScreenRect().size.x <= 0); ++index) {
			await new Promise((resolve) => requestAnimationFrame(resolve));
		}
		await new Promise((resolve) => requestAnimationFrame(resolve));
		await new Promise((resolve) => requestAnimationFrame(resolve));
		const gl = engine.getGraphic().getWebGL2RenderingContext();
		const screenRect = view.getScreenRect();
		const width = Math.round(screenRect.size.x);
		const height = Math.round(screenRect.size.y);
		const left = Math.round(screenRect.position.x);
		const bottom = gl.drawingBufferHeight - Math.round(screenRect.position.y) - height;
		const readViewPixels = () => new Promise((resolve) => requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				const pixels = new Uint8Array(width * height * 4);
				gl.readPixels(left, bottom, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
				resolve(pixels);
			});
		}));
		const viewPixels = await readViewPixels();
		const viewPoint = view.getCamera().projectToView(0, 0.9, 0, Rect.create(0, 0, width, height));
		// 엔진 안에서 컨텍스트를 잃었다 되살린다.
		const extension = gl.getExtension("WEBGL_lose_context");
		const waitForEvent = (name) => new Promise((resolve) => canvas.addEventListener(name, resolve, { once: true }));
		const lostPromise = waitForEvent("webglcontextlost");
		extension.loseContext();
		await lostPromise;
		await new Promise((resolve) => setTimeout(resolve, 100));
		const restoredPromise = waitForEvent("webglcontextrestored");
		extension.restoreContext();
		await restoredPromise;
		toonScene.getRenderer().setAsyncProgramBuild(false);
		await toonScene.waitUntilReady();
		const restoredPixels = await readViewPixels();
		// 같은 크기의 캔버스에 바로.
		const directCanvas = Object.assign(document.createElement("canvas"), { width: width, height: height });
		const directGl = directCanvas.getContext("webgl2", { antialias: false, stencil: true, preserveDrawingBuffer: true });
		const directScene = await createToonScene(directGl);
		directScene.draw();
		const directPixels = new Uint8Array(width * height * 4);
		directGl.readPixels(0, 0, width, height, directGl.RGBA, directGl.UNSIGNED_BYTE, directPixels);
		const scenePoint = directScene.getCamera().projectToView(0, 0.9, 0, Rect.create(0, 0, width, height));
		let differenceCount = 0;
		let filledCount = 0;
		let restoredDifferenceCount = 0;
		for (let index = 0; index < viewPixels.length; index += 4) {
			restoredDifferenceCount += [0, 1, 2].some((channel) => viewPixels[index + channel] !== restoredPixels[index + channel]) ? 1 : 0;
			filledCount += viewPixels[index] > 0 ? 1 : 0;
			differenceCount += [0, 1, 2].some((channel) => Math.abs(viewPixels[index + channel] - directPixels[index + channel]) > 1) ? 1 : 0;
		}
		toonScene.detachFromView(view);
		const isDetached = view.getRenderer() === null;
		toonScene.destroy();
		directScene.destroy();
		return { width: width, height: height, differenceCount: differenceCount, restoredDifferenceCount: restoredDifferenceCount, filledCount: filledCount, viewPoint: [viewPoint.x, viewPoint.y], scenePoint: [scenePoint.x, scenePoint.y], isDetached: isDetached };
	});
	check(attached.filledCount > attached.width * attached.height * 0.9, `노드 뷰에 그려졌다: ${attached.filledCount} / ${attached.width * attached.height}`);
	checkEqual(attached.differenceCount, 0, "노드 뷰와 캔버스의 다른 화소");
	checkEqual(attached.restoredDifferenceCount, 0, "엔진 안에서 되살린 화면의 다른 화소");
	checkNear(attached.viewPoint, attached.scenePoint, 0.01, "뷰의 카메라");
	check(attached.isDetached, "떼면 렌더러를 놓는다");

	//==============================================================================
	// 11. 여럿 고치기.
	//==============================================================================
	const listed = await runInPage(async () => {
		const { vanilla, countDifferences, createScene, drawScene } = window.helpers;
		const data = {
			kind: "scene3d", version: 1, cameras: [{ name: "main", eyePosition: [0, 4, 8], targetPosition: [0, 0, 0] }], shadow: { resolution: 512 },
			materials: [{ name: "red", baseColorFactor: [0.8, 0.2, 0.2] }], objects: [{ name: "ground", mesh: { type: "plane", width: 12, depth: 12 } }],
		};
		const settingsList = [{ name: "leaf", parent: "row", mesh: { type: "sphere", radius: 0.3 }, position: [0, 1, 0] }, { name: "row", position: [0, 0, -1] }];
		for (let index = 0; index < 8; ++index) {
			settingsList.push({ name: "box " + index, parent: "row", mesh: { type: "box", width: 0.6, height: 0.6, depth: 0.6 }, position: [index - 3.5, 0.3, 0], ...(index % 2 === 0 ? { material: "red" } : {}) });
		}
		const changeList = settingsList.slice(2).map((settings, index) => ({ name: settings.name, position: [index - 3.5, 0.3, index * 0.3], drawOptions: { castsShadow: index % 3 !== 0 } }));
		// 하나씩.
		const singleScene = await createScene(data);
		await singleScene.addObject(settingsList[1]);
		await singleScene.addObject(settingsList[0]);
		for (const settings of settingsList.slice(2)) {
			await singleScene.addObject(settings);
		}
		const singlePixels = drawScene(singleScene);
		for (const change of changeList) {
			await singleScene.findObject(change.name).setSettings(change);
		}
		const singleChangedPixels = drawScene(singleScene);
		singleScene.destroy();
		// 한꺼번에.
		const scene = await createScene(data);
		const objectList = await scene.addObjectList(settingsList);
		const addedPixels = drawScene(scene);
		await scene.setObjectSettingsList(changeList);
		const changedPixels = drawScene(scene);
		const text = scene.toJsonText();
		const messageList = [];
		const readError = (callback) => {
			try {
				callback();
				messageList.push("");
			}
			catch (error) {
				messageList.push(error.message);
			}
		};
		readError(() => scene.addObjectList([{ name: "new" }, { name: "new" }]));
		readError(() => scene.addObjectList([{ name: "new" }, { name: "row" }]));
		readError(() => scene.addObjectList([{ name: "new", parent: "newer" }, { name: "newer", parent: "new" }]));
		readError(() => scene.addObjectList([{ name: "new" }, { name: "newer", parent: "nothing" }]));
		readError(() => scene.addObjectList([{ name: "new" }, { name: "newer", material: "nothing" }]));
		readError(() => scene.setObjectSettingsList([{ name: "row", position: [1, 2, 3] }, { name: "leaf", position: "here" }]));
		readError(() => scene.setObjectSettingsList([{ name: "row", position: [1, 2, 3] }, { name: "nothing" }]));
		readError(() => scene.setObjectSettingsList([{ name: "leaf", position: [1, 2, 3] }, { name: "row", parent: "leaf" }]));
		const isTextKept = scene.toJsonText() === text;
		// 파일 하나를 읽지 못하면 모두 앞의 값으로.
		let isChangeRejected = false;
		await scene.setObjectSettingsList([{ name: "row", position: [5, 0, 0] }, { name: "box 0", mesh: null, model: "examples/ancientmountain/assets/fox.glb" }, { name: "box 1", mesh: null, model: "nothing.glb" }]).catch(() => {
			isChangeRejected = true;
		});
		let isAddRejected = false;
		await scene.addObjectList([{ name: "new", mesh: { type: "box" } }, { name: "newer", model: "nothing.glb" }]).catch(() => {
			isAddRejected = true;
		});
		const isTextRestored = scene.toJsonText() === text;
		const restoredPixels = drawScene(scene);
		// 부모 바꿔치기. (한 번에 하나씩이면 돌고 도는 부모가 되는 고침)
		await scene.setObjectSettingsList([{ name: "row", parent: "leaf" }, { name: "leaf", parent: null }]);
		const rowHeight = objectList[2].getWorldMatrix().getElements()[13];
		scene.removeObjectList(["row", "nothing", "box 3"]);
		const nameList = scene.getObjectNameList();
		readError(() => objectList[1].setSettings({ position: [0, 0, 0] }));
		const result = {
			added: countDifferences(singlePixels, addedPixels), changed: countDifferences(singleChangedPixels, changedPixels), restored: countDifferences(changedPixels, restoredPixels),
			nameList: objectList.map((object) => object.getName()), messageList: messageList, isTextKept: isTextKept, isTextRestored: isTextRestored, isChangeRejected: isChangeRejected, isAddRejected: isAddRejected, rowHeight: rowHeight, finalNameList: nameList,
			isLeafFound: scene.findObject("leaf") === objectList[0], isRowFound: scene.findObject("row") !== null,
		};
		scene.destroy();
		return result;
	});
	checkEqual([listed.added, listed.changed, listed.restored].join(), "0,0,0", "여럿 고친 화면과 하나씩 고친 화면의 다른 화소");
	checkEqual(listed.nameList.slice(0, 3).join(), "leaf,row,box 0", "준 차례의 손잡이");
	["\"new\" 이(가) 겹친다", "\"row\" 이(가) 겹친다", "돌고 돈다", "\"nothing\" 이(가) 없다", "재질 \"nothing\"", "position", "\"nothing\" 이(가) 없다", "돌고 돈다", "뺀 물체"].forEach((text, index) => {
		check(listed.messageList[index].includes(text), `여럿 고치기의 오류 ${index}: ${listed.messageList[index]}`);
	});
	check(listed.isTextKept, "틀린 것이 하나라도 있으면 아무것도 바뀌지 않는다");
	check(listed.isChangeRejected && listed.isAddRejected && listed.isTextRestored, "파일을 읽지 못하면 모두 앞의 값으로");
	checkNear([listed.rowHeight], [1.3], 1e-6, "부모를 바꾼 뒤의 자리");
	checkEqual(listed.finalNameList.join() + listed.isLeafFound + listed.isRowFound, "ground,leaftruefalse", "여럿 빼기 (딸린 것까지)");

	//==============================================================================
	// 12. 묶어 그리기.
	//==============================================================================
	const batched = await runInPage(async () => {
		const { countDifferences, createScene, drawScene, gl } = window.helpers;
		// 도형의 outlineWidth 가 0 아래면 껍데기가 없는 같은 도형이고, 빈 morphWeights 는 저만의 인스턴스로 그린다. (하나씩 그리는 견줄 씬)
		const createData = (isSeparate) => {
			const objects = [{ name: "ground", mesh: { type: "plane", width: 30, depth: 30 } }];
			for (let index = 0; index < 24; ++index) {
				const position = [(index % 6) * 2 - 5, 0.5, Math.floor(index / 6) * -2];
				objects.push({ name: "box " + index, mesh: { type: "box", ...(isSeparate ? { outlineWidth: -index } : {}) }, position: position, scale: [index % 5 === 0 ? -1 : 1, 1, 1], material: index % 2 === 0 ? "red" : "toon" });
				objects.push({ name: "fox " + index, model: "examples/ancientmountain/assets/fox.glb", position: [position[0] + 1, 0, position[2] + 1], scale: [0.01, 0.01, 0.01], ...(isSeparate ? { morphWeights: {} } : {}) });
			}
			return {
				kind: "scene3d", version: 1, cameras: [{ name: "main", eyePosition: [0, 6, 9], targetPosition: [0, 0, -2] }], shadow: { resolution: 512 }, screenOutline: { width: 1 },
				materials: [{ name: "red", baseColorFactor: [0.8, 0.2, 0.2] }, { name: "toon", type: "toon", tintColor: [0.3, 0.6, 0.9, 1] }, { name: "late", type: "unlit", depthWrite: false }], objects: objects,
			};
		};
		const drawBoth = (scenes) => {
			const pixelsList = scenes.map((scene) => drawScene(scene));
			return countDifferences(pixelsList[0], pixelsList[1]);
		};
		const readDrawCount = (scene) => scene.getRenderer().getFrameStatistics().drawCallCount;
		const scenes = [await createScene(createData(false)), await createScene(createData(true))];
		const differenceList = [drawBoth(scenes)];
		const drawCountList = scenes.map(readDrawCount);
		// 클립을 돌리는 것, 게임이 꺼내 간 것, 깊이를 쓰지 않는 것, 숨긴 것, 뺀 것.
		for (const scene of scenes) {
			await scene.setObjectSettingsList([{ name: "fox 3", animation: { clip: "Run", time: 0.3 } }, { name: "box 4", material: "late" }, { name: "box 5", isVisible: false }]);
			scene.removeObjectList(["box 0", "fox 0"]);
		}
		differenceList.push(drawBoth(scenes));
		for (const scene of scenes) {
			const model = scene.findObject("fox 7").getModel();
			model.playAnimation("Walk");
			model.update(0.4);
		}
		differenceList.push(drawBoth(scenes));
		const isPoseSeen = countDifferences(drawScene(scenes[0]), (await (async () => {
			await scenes[0].findObject("fox 7").setSettings({ isVisible: false });
			return drawScene(scenes[0]);
		})())) > 0;
		const errorCode = gl.getError();
		scenes.forEach((scene) => scene.destroy());
		return { differences: differenceList.join(), drawCountList: drawCountList, isPoseSeen: isPoseSeen, errorCode: errorCode };
	});
	checkEqual(batched.differences, "0,0,0", "묶어 그린 화면과 하나씩 그린 화면의 다른 화소");
	check(batched.drawCountList[0] <= 14 && batched.drawCountList[1] >= 40, `그리기 수 ${batched.drawCountList.join()}`);
	check(batched.isPoseSeen, "게임이 꺼내 간 모형의 자세가 보인다");
	checkEqual(batched.errorCode, 0, "GL 오류");

	//==============================================================================
	// 13. 이름과 차례.
	//==============================================================================
	const renamed = await runInPage(async () => {
		const { countDifferences, createScene, drawScene } = window.helpers;
		const data = {
			kind: "scene3d", version: 1, cameras: [{ name: "main", eyePosition: [0, 2, 6], targetPosition: [0, 0, 0], fit: { object: "table" } }],
			materials: [{ name: "red", baseColorFactor: [0.8, 0.2, 0.2] }, { name: "blue", baseColorFactor: [0.2, 0.3, 0.9] }],
			objects: [{ name: "table", mesh: { type: "box", width: 2, height: 0.2 }, material: "blue" }, { name: "cup", parent: "table", position: [0, 0.5, 0], mesh: { type: "cylinder" }, material: "red" }, { name: "fox", model: "examples/ancientmountain/assets/fox.glb", scale: [0.01, 0.01, 0.01], position: [1.5, 0, 0], drawableMaterials: [{ drawable: 0, material: "red" }] }],
		};
		const scene = await createScene(data);
		const pixels = drawScene(scene);
		const table = scene.findObject("table");
		scene.renameObject("table", "desk");
		scene.renameMaterial("red", "scarlet");
		const differenceList = [countDifferences(pixels, drawScene(scene))];
		const savedScene = await createScene(scene.toJsonText());
		differenceList.push(countDifferences(pixels, drawScene(savedScene)));
		savedScene.destroy();
		const cup = scene.findObject("cup").getSettings();
		const nameText = [table.getName(), cup.parent, cup.material, scene.findObject("fox").getSettings().drawableMaterials[0].material, scene.getCameraSettings("main").fit.object, scene.findObject("table"), scene.getMaterialNameList().join("+")].join();
		// 읽는 사이 이름을 바꾼 고침이 실패하면 앞의 값에 새 이름이다.
		const changePromise = scene.setObjectSettingsList([{ name: "desk", mesh: null, model: "nothing.glb" }, { name: "cup", position: [0, 1, 0] }]);
		scene.renameObject("desk", "bench");
		scene.renameMaterial("blue", "navy");
		const failure = await changePromise.then(() => "", (error) => error.message);
		const bench = scene.findObject("bench").getSettings();
		const revertedText = [bench.mesh.type, bench.material, scene.findObject("cup").getSettings().parent].join();
		differenceList.push(countDifferences(pixels, drawScene(scene)));
		const readError = (task) => {
			try {
				task();
				return "";
			}
			catch (error) {
				return error.message;
			}
		};
		const errorList = [() => scene.renameObject("nothing", "a"), () => scene.renameObject("cup", ""), () => scene.renameObject("cup", "fox"), () => scene.renameMaterial("nothing", "a"), () => scene.renameMaterial("navy", "scarlet"), () => scene.reorderObjectList(["nothing"]), () => scene.reorderObjectList(["cup"], "cup")].map(readError);
		// 차례.
		scene.reorderObjectList(["fox", "bench"]);
		const orderList = [scene.getObjectNameList().join()];
		scene.reorderObjectList(["bench"], "cup");
		orderList.push(scene.getObjectNameList().join());
		scene.reorderObjectList(["fox", "cup", "bench"]);
		orderList.push(JSON.parse(scene.toJsonText()).objects.map((object) => object.name).join());
		scene.destroy();
		// 구운 것은 구울 때의 이름을 남긴다. (빈 물체는 적지 않는다)
		const bakedScene = await createScene({ kind: "scene3d", version: 1, objects: [{ name: "wall", mesh: { type: "box" } }, { name: "group" }] });
		const lightmapPromise = bakedScene.setSettings("lightmap", "nothing.json").catch(() => {});
		bakedScene.renameObject("wall", "tower");
		bakedScene.renameObject("group", "room");
		const bakedText = [bakedScene.findObject("tower").getSettings().lightmapName, bakedScene.findObject("room").getSettings().lightmapName].join();
		await lightmapPromise;
		bakedScene.destroy();
		return { differences: differenceList.join(), nameText: nameText, failure: failure, revertedText: revertedText, errorList: errorList, orderText: orderList.join(" "), bakedText: bakedText };
	});
	checkEqual(renamed.differences, "0,0,0", "이름을 바꾼 화면의 다른 화소");
	checkEqual(renamed.nameText, "desk,desk,scarlet,scarlet,desk,,scarlet+blue", "따라 바뀐 이름");
	check(renamed.failure.includes("nothing.glb"), "읽지 못한 고침: " + renamed.failure);
	checkEqual(renamed.revertedText, "box,navy,bench", "되돌린 값의 이름");
	["\"nothing\" 이(가) 없다", "name 이(가) 없다", "\"fox\" 이(가) 겹친다", "\"nothing\" 이(가) 없다", "\"scarlet\" 이(가) 겹친다", "\"nothing\" 이(가) 없다", "\"cup\" 앞에 놓지 못한다"].forEach((message, index) => check(renamed.errorList[index].includes(message), `${message}: ${renamed.errorList[index]}`));
	checkEqual(renamed.orderText, "cup,fox,bench bench,cup,fox fox,cup,bench", "차례");
	checkEqual(renamed.bakedText, "wall,", "구울 때의 이름");

	//==============================================================================
	// 14. 표시.
	//==============================================================================
	const tagged = await runInPage(async () => {
		const { createScene } = window.helpers;
		const readNames = (objectList) => objectList.map((object) => object.getName()).join("+");
		const scene = await createScene({ kind: "scene3d", version: 1, objects: [{ name: "a", tag: "coin", userData: { value: 5, rule: { kind: "gold", list: [1, { deep: true }] } } }, { name: "b", tag: "coin", userData: { value: 1 } }, { name: "c", tag: "Coin" }, { name: "d" }] });
		const resultList = [readNames(scene.findObjectsByTag("coin")), readNames(scene.findObjectsByTag("none")), readNames(scene.findObjectsByUserData("value")), readNames(scene.findObjectsByUserData("value", 1)), readNames(scene.findObjectsByUserData("rule", { list: [1, { deep: true }], kind: "gold" })), readNames(scene.findObjectsByUserData("toString"))];
		const [a, d] = [scene.findObject("a"), scene.findObject("d")];
		await scene.setObjectSettingsList([{ name: "a", tag: null, userData: { value: null, owner: "me" } }, { name: "d", tag: "coin" }]);
		resultList.push(readNames(scene.findObjectsByTag("coin")), JSON.stringify(a.getUserData()), a.getTag() + "|" + d.getTag(), JSON.stringify(d.getUserData()));
		const text = scene.toJsonText();
		const copy = await createScene(text);
		const isSame = copy.toJsonText() === text;
		copy.destroy();
		const errorList = [];
		for (const settings of [{ tag: 3 }, { userData: [1] }, { userData: "gold" }]) {
			try {
				d.setSettings(settings);
			}
			catch (error) {
				errorList.push(error.message);
			}
		}
		scene.destroy();
		return { resultText: resultList.join(" "), isSame: isSame, errorText: errorList.join() };
	});
	checkEqual(tagged.resultText, "a+b  a+b b a  b+d {\"rule\":{\"kind\":\"gold\",\"list\":[1,{\"deep\":true}]},\"owner\":\"me\"} |coin {}", "태그와 사용자 데이터");
	check(tagged.isSame, "표시의 왕복");
	check(/tag 은\(는\) 글.*userData 은\(는\) 객체.*userData 은\(는\) 객체/.test(tagged.errorText), "표시의 꼴: " + tagged.errorText);

	//==============================================================================
	// 15. 프리팹.
	//==============================================================================
	const prefabbed = await runInPage(async () => {
		const { countDifferences, createScene, drawScene } = window.helpers;
		const foxBytes = new Uint8Array(await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer());
		const pictureBytes = new Uint8Array(await (await fetch("examples/assets/spritesheet.png")).arrayBuffer());
		const camera = { name: "main", eyePosition: [0, 3, 8], targetPosition: [0, 0, 0] };
		const shadow = { resolution: 512 };
		const leaf = { kind: "scene3d", version: 1, materials: [{ name: "skin", type: "toon", tintColor: [0.4, 0.8, 0.3, 1] }], objects: [{ name: "ball", mesh: { type: "sphere", radius: 0.4 }, material: "skin", tag: "leaf" }] };
		const tree = {
			kind: "scene3d", version: 1, light: { sunColor: [1, 0, 0] }, cameras: [{ name: "own", eyePosition: [9, 9, 9] }], environment: { backgroundColor: [1, 0, 1] },
			materials: [{ name: "skin", baseColorTexture: "../pictures/icons.png" }],
			objects: [{ name: "trunk", mesh: { type: "box", height: 2 }, material: "skin", isSlot: true }, { name: "crown", parent: "trunk", prefab: "parts/leaf.scene3d.json", position: [0, 1.4, 0], userData: { fruit: 3 } }, { name: "fox", model: "../fox.glb", scale: [0.01, 0.01, 0.01], position: [1, 0, 0], animation: { clip: "Survey", time: 1 } }],
		};
		const write = (value) => new TextEncoder().encode(JSON.stringify(value));
		const fileTable = new Map([["maps/tree.scene3d.json", write(tree)], ["maps/parts/leaf.scene3d.json", write(leaf)], ["pictures/icons.png", pictureBytes], ["fox.glb", foxBytes]]);
		const readList = [];
		const readFile = async (path) => {
			readList.push(path);
			if (!fileTable.has(path)) {
				throw new Error("missing file " + path);
			}
			return fileTable.get(path);
		};
		const data = {
			kind: "scene3d", version: 1, cameras: [camera], shadow: shadow, materials: [{ name: "skin", baseColorFactor: [0.2, 0.2, 0.9] }],
			objects: [{ name: "ground", mesh: { type: "plane", width: 12, depth: 12 }, material: "skin" }, { name: "tree 1", prefab: "maps/tree.scene3d.json", position: [-2, 0, 0], tag: "tree" }, { name: "tree 2", prefab: "maps/tree.scene3d.json", position: [2, 0, 0], rotation: [0, 0.38268343, 0, 0.92387953], scale: [1, 1.5, 1], userData: { age: 7 } }, { name: "last", mesh: { type: "box" }, position: [0, 0.5, 2] }],
		};
		// 손으로 적은 같은 씬.
		const written = JSON.parse(JSON.stringify(data));
		written.materials.push({ name: "bark", baseColorTexture: "pictures/icons.png" }, { name: "green", type: "toon", tintColor: [0.4, 0.8, 0.3, 1] });
		written.objects = written.objects.flatMap((object) => {
			if (object.prefab === undefined) {
				return [object];
			}
			delete object.prefab;
			const name = object.name;
			return [object, { name: name + "/trunk", parent: name, mesh: { type: "box", height: 2 }, material: "bark" }, { name: name + "/crown", parent: name + "/trunk", position: [0, 1.4, 0] }, { name: name + "/crown/ball", parent: name + "/crown", mesh: { type: "sphere", radius: 0.4 }, material: "green" }, { name: name + "/fox", parent: name, model: "fox.glb", scale: [0.01, 0.01, 0.01], position: [1, 0, 0], animation: { clip: "Survey", time: 1 } }];
		});
		const writtenScene = await createScene(written, readFile);
		const pixels = drawScene(writtenScene);
		readList.length = 0;
		const text = JSON.stringify(data);
		const scene = await createScene(data, readFile);
		const differenceList = [countDifferences(pixels, drawScene(scene))];
		const readText = readList.slice().sort().join();
		const isBoundsSame = JSON.stringify(scene.getBounds()) === JSON.stringify(writtenScene.getBounds()) && scene.findObject("tree 1").getBounds().maximum[1] > 1.79;
		writtenScene.destroy();
		const readNames = (list) => list.map((object) => object.getName()).join("+");
		const first = scene.findObject("tree 1");
		const ball = scene.findObject("tree 2/crown/ball");
		const nameList = [scene.getObjectNameList().join("+"), readNames(first.getPrefabObjectList()), readNames(scene.findObjectsByTag("leaf")), readNames(scene.findObjectsByUserData("fruit", 3)), ball.getPrefabRoot().getName(), String(first.getPrefabRoot()), String(scene.findSlot()), ball.getSettings().material, scene.getMaterialNameList().join("+"), scene.getMaterialSettings("maps/tree.scene3d.json#skin").baseColorTexture];
		const isTextSame = JSON.stringify(JSON.parse(scene.toJsonText()).objects) === JSON.stringify(JSON.parse(text).objects);
		// 놓은 자리의 값, 이름, 차례, 더하고 빼기.
		await first.setSettings({ position: [-3, 0, 0], isVisible: false });
		const movedList = [scene.findObject("tree 1/crown/ball").getWorldMatrix().getElements()[12], first.getBounds().minimum[0] < -3.4];
		await first.setSettings({ position: [-2, 0, 0], isVisible: null });
		scene.renameObject("tree 1", "oak");
		scene.reorderObjectList(["last", "oak"]);
		nameList.push(readNames(scene.findObjectsByTag("leaf")), scene.getObjectNameList().join("+"), scene.findObject("oak/crown/ball").getSettings().parent, String(scene.findObject("tree 1/trunk")));
		scene.reorderObjectList(["ground", "oak", "tree 2", "last"]);
		await scene.addObject({ name: "tree 3", prefab: "maps/tree.scene3d.json" });
		nameList.push(String(readNames(scene.findObjectsByTag("leaf")).split("+").length));
		scene.removeObject("tree 3");
		nameList.push(String(scene.findObject("tree 3/trunk")));
		// 안의 물체를 가리키던 칸도 따라 바뀐다. (이름의 앞이 같은 다른 물체는 그대로)
		const fitScene = await createScene({ ...data, cameras: [{ name: "inner", eyePosition: [0, 2, 6], targetPosition: [0, 0, 0], fit: { object: "tree 1/crown/ball" } }, { name: "other", fit: { object: "tree 2/trunk" } }] }, readFile);
		const fitPixels = drawScene(fitScene);
		fitScene.renameObject("tree 1", "oak");
		differenceList.push(countDifferences(fitPixels, drawScene(fitScene)));
		nameList.push(fitScene.getCameraNameList().map((name) => fitScene.getCameraSettings(name).fit.object).join("+"));
		fitScene.destroy();
		differenceList.push(countDifferences(pixels, drawScene(scene)));
		// 막는 것.
		const errorList = [];
		const readError = async (task) => {
			try {
				await task();
				errorList.push("");
			}
			catch (error) {
				errorList.push(error.message);
			}
		};
		await readError(() => ball.setSettings({ position: [0, 0, 0] }));
		await readError(() => scene.renameObject("oak/trunk", "a"));
		scene.removeObject("oak/trunk");
		await readError(() => scene.reorderObjectList(["oak/trunk"]));
		await readError(() => scene.addObject({ name: "nest", parent: "oak/trunk" }));
		await readError(() => scene.addObject({ name: "both", prefab: "maps/tree.scene3d.json", mesh: { type: "box" } }));
		await readError(() => scene.addObject({ name: "none", prefab: "nothing.scene3d.json" }));
		await readError(() => scene.setMaterialSettings("maps/tree.scene3d.json#skin", { roughnessFactor: 1 }));
		fileTable.set("wrong.scene3d.json", write({ kind: "scene3d", version: 1, objects: [{ name: "a", parent: "b" }] }));
		await readError(() => scene.addObject({ name: "wrong", prefab: "wrong.scene3d.json" }));
		fileTable.set("a.scene3d.json", write({ kind: "scene3d", version: 1, objects: [{ name: "b", prefab: "b.scene3d.json" }] }));
		fileTable.set("b.scene3d.json", write({ kind: "scene3d", version: 1, objects: [{ name: "a", prefab: "./a.scene3d.json" }] }));
		await readError(() => scene.addObject({ name: "loop", prefab: "a.scene3d.json" }));
		await scene.addObject({ name: "tree 4/trunk" });
		await readError(() => scene.addObject({ name: "tree 4", prefab: "maps/tree.scene3d.json" }));
		scene.removeObject("tree 4/trunk");
		nameList.push(scene.getObjectNameList().join("+"));
		// 원본 다시 읽기. (안의 프리팹을 고치면 그것을 품은 것이 모두 바뀐다, 틀린 파일이면 그대로)
		await readError(() => scene.reloadPrefab("maps/parts/leaf.scene3d.json", write({ kind: "scene3d", version: 1, objects: [{ name: "ball", mesh: { type: "sphere" }, material: "nothing" }] })));
		await readError(() => scene.reloadPrefab("maps/tree.scene3d.json", write({ ...tree, materials: [{ name: "skin" }], objects: [...tree.objects, { name: "extra", model: "nothing.glb" }] })));
		differenceList.push(countDifferences(pixels, drawScene(scene)));
		leaf.materials[0].tintColor = [0.9, 0.2, 0.2, 1];
		leaf.objects.push({ name: "worm", tag: "worm" });
		await scene.reloadPrefab("maps/parts/leaf.scene3d.json", write(leaf));
		const isChanged = countDifferences(pixels, drawScene(scene)) > 20;
		nameList.push(readNames(scene.findObjectsByTag("worm")), scene.findObject("oak") === first ? "same" : "other", ball === scene.findObject("tree 2/crown/ball") ? "same" : "other");
		const changedPixels = drawScene(scene);
		fileTable.set("maps/parts/leaf.scene3d.json", write(leaf));
		const reopenedScene = await createScene(scene.toJsonText(), readFile);
		differenceList.push(countDifferences(changedPixels, drawScene(reopenedScene)));
		reopenedScene.destroy();
		// 프리팹을 떼고 모형 끼우기.
		await first.setModel("fox.glb");
		nameList.push(readNames(first.getPrefabObjectList()), Object.keys(first.getSettings()).join("+"));
		// 읽는 사이 이름을 바꾸거나 빼기.
		const slowPromise = scene.addObjectList([{ name: "slow 1", prefab: "maps/tree.scene3d.json" }, { name: "slow 2", prefab: "maps/tree.scene3d.json" }]);
		scene.renameObject("slow 1", "quick");
		scene.removeObject("slow 2");
		await slowPromise;
		nameList.push(String(scene.findObject("quick/crown/ball") !== null), String(scene.findObject("slow 1/trunk")), String(scene.findObject("slow 2/trunk")));
		const errorCode = window.helpers.gl.getError();
		scene.destroy();
		return { differences: differenceList.join(), readText: readText, isBoundsSame: isBoundsSame, nameList: nameList, isTextSame: isTextSame, movedText: movedList.join(), errorList: errorList, isChanged: isChanged, errorCode: errorCode };
	});
	checkEqual(prefabbed.differences, "0,0,0,0,0", "프리팹 화면의 다른 화소");
	checkEqual(prefabbed.readText, "fox.glb,maps/parts/leaf.scene3d.json,maps/tree.scene3d.json,pictures/icons.png", "읽은 파일");
	check(prefabbed.isBoundsSame, "프리팹의 상자");
	check(prefabbed.isTextSame, "프리팹의 저장");
	checkEqual(prefabbed.movedText, "-3,true", "옮기고 숨긴 프리팹");
	checkEqual(prefabbed.nameList.join("|"), [
		"ground+tree 1+tree 2+last", "tree 1/trunk+tree 1/crown+tree 1/crown/ball+tree 1/fox", "tree 1/crown/ball+tree 2/crown/ball", "tree 1/crown+tree 2/crown", "tree 2", "null", "null", "maps/parts/leaf.scene3d.json#skin", "skin", "pictures/icons.png",
		"tree 2/crown/ball+oak/crown/ball", "ground+tree 2+last+oak", "oak/crown", "null", "3", "null", "oak/crown/ball+tree 2/trunk", "ground+oak+tree 2+last", "oak/crown/worm+tree 2/crown/worm", "same", "other", "", "name+position+tag+model", "true", "null", "null",
	].join("|"), "프리팹의 이름");
	["프리팹 안의 물체 \"tree 2/crown/ball\"", "프리팹 안의 물체", "프리팹 안의 물체", "부모 \"oak/trunk\" 이(가) 없다", "prefab 과 mesh 이(가) 같이 있다", "nothing.scene3d.json", "프리팹 안의 재질", "wrong.scene3d.json 을(를) 읽지 못했다", "(a.scene3d.json → b.scene3d.json → a.scene3d.json)", "\"tree 4/trunk\" 이(가) 겹친다", "leaf.scene3d.json 을(를) 읽지 못했다", "nothing.glb"].forEach((message, index) => check(prefabbed.errorList[index].includes(message), `${message}: ${prefabbed.errorList[index]}`));
	check(prefabbed.isChanged, "원본을 고친 화면");
	checkEqual(prefabbed.errorCode, 0, "GL 오류");

	//==============================================================================
	// 16. 지형.
	//==============================================================================
	const terrained = await runInPage(async () => {
		const { vanilla, canvas, gl, readPixels, countDifferences, createScene, drawScene } = window.helpers;
		const { Camera3D, DrawQueue3D, ShadowFilter, ShadowMap, Terrain3D, TerrainData, TerrainLayerSet, TerrainMaterial, TerrainToonMaterial, ToonRenderer } = vanilla;
		const createPattern = async (first, second) => {
			const board = new OffscreenCanvas(16, 16);
			const context = board.getContext("2d");
			context.fillStyle = first;
			context.fillRect(0, 0, 16, 16);
			context.fillStyle = second;
			context.fillRect(0, 0, 8, 8);
			context.fillRect(8, 8, 8, 8);
			return new Uint8Array(await (await board.convertToBlob({ type: "image/png" })).arrayBuffer());
		};
		const terrainData = TerrainData.create({ resolution: 65, width: 24, depth: 16, layerCount: 3, weightResolution: 64 });
		terrainData.raiseHeights({ x: 12, z: 8, radius: 6, strength: 3 });
		terrainData.addHeightNoise({ x: 12, z: 8, radius: 20, strength: 0.4 }, 3, 5);
		terrainData.paintLayer({ x: 12, z: 8, radius: 4, strength: 0.8 }, 1);
		terrainData.paintLayer({ x: 5, z: 5, radius: 3 }, 2);
		const fileTable = {
			"maps/ground.terrain": terrainData.writeBytes(), "maps/grass.png": await createPattern("#3c7a2c", "#5a9a3c"), "maps/height.png": await createPattern("#404040", "#c0c0c0"),
			"maps/normal.png": await createPattern("#8080ff", "#a070f0"), "maps/rough.png": await createPattern("#ffcc00", "#cc6600"), "broken.terrain": new Uint8Array([86, 84, 69, 82, 1, 0]),
		};
		const readFile = async (path) => {
			if (fileTable[path] === undefined) {
				throw new Error("missing file " + path);
			}
			return fileTable[path].slice();
		};
		const terrain = {
			file: "maps/ground.terrain",
			layers: [
				{ name: "grass", tileSize: 3, roughness: 0.8, normalScale: 0.7, baseColorTexture: "maps/grass.png", heightTexture: "maps/height.png", normalTexture: "maps/normal.png", occlusionRoughnessTexture: "maps/rough.png" },
				{ name: "dirt", tileSize: 2, color: [0.5, 0.35, 0.2] }, { name: "rock", color: [0.4, 0.4, 0.45], metallic: 0.2, roughness: 0.5 },
			],
			textureSize: 32, anisotropy: 2, isTriplanar: true, triplanarSharpness: 6, isHeightBlended: true, heightTransition: 0.35, pixelError: 8, patchSize: 16,
		};
		const createData = (object, data = {}) => ({
			kind: "scene3d", version: 1, colorSpace: "linear",
			cameras: [{ name: "main", fieldOfView: 0.8, farDistance: 100, eyePosition: [0, 12, 20], targetPosition: [0, 0, 0] }],
			light: { sunDirection: [-0.5, -1, -0.4], sunColor: [1, 0.95, 0.9], skyColor: [0.3, 0.35, 0.45], groundColor: [0.2, 0.18, 0.15] },
			shadow: { resolution: 512, filter: "pcss16", strength: 0.8, depthBias: 1.5, normalBias: 1, focusPosition: [0, 0, 0], extent: 16, nearDistance: 0.5, farDistance: 60 },
			objects: [{ name: "ground", position: [-12, 0.5, -8], terrain: terrain, drawOptions: { castsShadow: true }, ...object }], ...data,
		});
		const drawByHand = async (isToon) => {
			const renderer = new ToonRenderer(gl, { colorSpace: "linear" });
			renderer.setAsyncProgramBuild(false);
			const lightEnvironment = renderer.getLightSet().getLightEnvironment();
			lightEnvironment.setLight([-0.5, -1, -0.4], [1, 0.95, 0.9], [0.3, 0.35, 0.45], [0.2, 0.18, 0.15]);
			const camera = new Camera3D();
			camera.setPerspective(0.8, 0.1, 100);
			camera.setAspectRatio(canvas.width / canvas.height);
			camera.lookAt([0, 12, 20], [0, 0, 0]);
			const layerSet = new TerrainLayerSet(renderer, { layerCount: 3, textureSize: 32, anisotropy: 2 });
			const decode = async (path) => createImageBitmap(new Blob([fileTable[path]]), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
			layerSet.setLayer(0, { tileSize: 3, roughness: 0.8, normalScale: 0.7 });
			layerSet.setLayer(1, { tileSize: 2, color: [0.5, 0.35, 0.2] });
			layerSet.setLayer(2, { color: [0.4, 0.4, 0.45], metallic: 0.2, roughness: 0.5 });
			layerSet.setLayerColorImages(0, await decode("maps/grass.png"), await decode("maps/height.png"));
			layerSet.setLayerDetailImages(0, await decode("maps/normal.png"), await decode("maps/rough.png"));
			const options = { isTriplanar: true, triplanarSharpness: 6, isHeightBlended: true, heightTransition: 0.35 };
			const ground = new Terrain3D(renderer, terrainData, { patchSize: 16 });
			ground.setMaterial(isToon ? new TerrainToonMaterial(layerSet, options) : new TerrainMaterial(layerSet, options));
			ground.setPosition(-12, 0.5, -8);
			ground.setPixelError(8);
			ground.setDrawOption("castsShadow", true);
			const shadowMap = new ShadowMap(gl, 512);
			shadowMap.setBias(1.5, 1);
			shadowMap.updateLightMatrix([0, 0, 0], [-0.5, -1, -0.4], 16, 0.5, 60);
			renderer.setShadowFilter(ShadowFilter.pcss16);
			renderer.setShadow(shadowMap, 0.8);
			const queue = new DrawQueue3D();
			ground.addToDrawQueue(queue, camera, canvas.height);
			queue.drawShadows(renderer, shadowMap);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, canvas.width, canvas.height);
			gl.disable(gl.SCISSOR_TEST);
			gl.depthMask(true);
			gl.colorMask(true, true, true, true);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
			queue.draw(renderer, camera);
			return readPixels();
		};
		const drawFresh = async (data) => {
			const fresh = await createScene(data, readFile);
			const pixels = drawScene(fresh);
			fresh.destroy();
			return pixels;
		};
		const scene = await createScene(createData({}), readFile);
		const pixels = drawScene(scene);
		const text = scene.toJsonText();
		const handDifferences = countDifferences(pixels, await drawByHand(false));
		const coveredCount = countDifferences(pixels, new Uint8Array(pixels.length).map((value, index) => index % 4 === 3 ? 255 : 0));
		const toonPixels = await drawFresh(createData({ terrain: { ...terrain, materialType: "toon" } }));
		const toonDifferences = countDifferences(toonPixels, await drawByHand(true));
		const reopened = await vanilla.Scene3D.createFromFiles(gl, text, readFile);
		reopened.getRenderer().setAsyncProgramBuild(false);
		const roundTrip = [countDifferences(pixels, drawScene(reopened)), reopened.toJsonText() === text];
		reopened.destroy();

		// 고친 화면은 처음부터 그렇게 적은 화면이다.
		const ground = scene.findObject("ground");
		const editList = [];
		let current = terrain;
		for (const changes of [
			{ materialType: "toon" }, { isTriplanar: null, isHeightBlended: false }, { heightTransition: 0.6, isHeightBlended: true, materialType: "lit" }, { pixelError: 0, patchSize: 32 },
			{ layers: [{ ...terrain.layers[0], tileSize: 5, baseColorTexture: "maps/height.png" }, terrain.layers[1]] }, { layers: null, textureSize: null }, terrain,
		]) {
			await ground.setSettings({ terrain: changes });
			current = JSON.parse(scene.toJsonText()).objects[0].terrain;
			editList.push(countDifferences(drawScene(scene), await drawFresh(createData({ terrain: current }))));
		}
		await ground.setSettings({ drawOptions: { castsShadow: null, receivesShadow: false } });
		editList.push(countDifferences(drawScene(scene), await drawFresh(createData({ drawOptions: { receivesShadow: false } }))));
		await ground.setSettings({ drawOptions: { castsShadow: true, receivesShadow: null } });

		// 붓으로 고치기. (나눠 쓰는 자료, 높이, 상자)
		await scene.addObject({ name: "copy", position: [30, 0, 0], terrain: { file: "maps/ground.terrain" } });
		const copy = scene.findObject("copy");
		const isDataShared = ground.getTerrainData() === copy.getTerrainData();
		const boundsBefore = ground.getBounds().maximum[1];
		const heightBefore = ground.readTerrainHeight(-8, -4);
		ground.updateTerrainHeights(ground.getTerrainData().raiseHeights({ x: 4, z: 4, radius: 3, strength: 8 }));
		ground.updateTerrainWeights(ground.getTerrainData().paintLayer({ x: 4, z: 4, radius: 3 }, 2));
		ground.updateTerrainHeights(null);
		const heights = [ground.readTerrainHeight(-8, -4) - heightBefore, copy.readTerrainHeight(34, 4) - ground.readTerrainHeight(-8, -4), ground.getBounds().maximum[1] - boundsBefore > 1, copy.getBounds().minimum[0]];
		scene.removeObject("copy");
		const editedBytes = ground.getTerrainData().writeBytes();
		const originalBytes = fileTable["maps/ground.terrain"];
		const editedPixels = drawScene(scene);
		fileTable["maps/ground.terrain"] = editedBytes;
		const edited = [countDifferences(editedPixels, await drawFresh(createData({}))), countDifferences(editedPixels, pixels) > 100];
		fileTable["maps/ground.terrain"] = originalBytes;
		// 고친 자료는 물체를 뺐다 넣어도 남고, 새 파일을 끼우면 그 파일이 된다.
		scene.removeObject("ground");
		await scene.addObject(createData({}).objects[0]);
		edited.push(countDifferences(editedPixels, drawScene(scene)));
		scene.setFileBytes("maps/ground.terrain", originalBytes);
		await scene.findObject("ground").setSettings({ terrain: { pixelError: 9 } });
		await scene.findObject("ground").setSettings({ terrain: { pixelError: 8 } });
		edited.push(countDifferences(pixels, drawScene(scene)));

		// 부모가 돌고 커도 곧게 선다.
		const half = Math.SQRT1_2;
		const parented = await createScene(createData({}, { objects: [{ name: "pivot", position: [-12, 0.5, -8], rotation: [0, half, 0, half], scale: [2, 2, 2] }, { ...createData({}).objects[0], position: undefined, parent: "pivot" }] }), readFile);
		const parentedDifferences = countDifferences(pixels, drawScene(parented));
		parented.destroy();

		// 프리팹은 제 폴더에서 경로를 푼다.
		const relativeText = JSON.stringify(terrain).replaceAll("maps/", "");
		fileTable["maps/island.scene3d.json"] = new TextEncoder().encode(JSON.stringify({ kind: "scene3d", version: 1, colorSpace: "linear", objects: [{ ...createData({}).objects[0], position: [0, 0, 0], terrain: JSON.parse(relativeText) }] }));
		const nested = await createScene(createData({}, { objects: [{ name: "island", prefab: "maps/island.scene3d.json", position: [-12, 0.5, -8] }] }), readFile);
		const prefabDifferences = countDifferences(pixels, drawScene(nested));
		const nestedHeight = nested.findObject("island/ground").readTerrainHeight(0, 0) - terrainData.readHeight(12, 8);
		nested.destroy();

		// 틀린 것은 거절되고 그대로다.
		const errorList = [];
		for (const changes of [
			{ terrain: { file: "nothing.terrain" } }, { terrain: { file: "broken.terrain" } }, { terrain: { file: "maps/grass.png" } }, { terrain: { layers: [{ baseColorTexture: "nothing.png" }] } }, { terrain: { layers: [{ baseColorTexture: "broken.terrain" }] } },
			{ rotation: [0, half, 0, half] }, { scale: [2, 1, 2] }, { mesh: { type: "box" } }, { terrain: { layers: [{ tileSize: 0 }] } }, { terrain: { file: null } },
		]) {
			try {
				await scene.findObject("ground").setSettings(changes);
				errorList.push("");
			}
			catch (error) {
				errorList.push(error.message);
			}
		}
		const keptDifferences = countDifferences(pixels, drawScene(scene));

		// 컨텍스트를 잃어도 붓으로 고친 것까지 돌아온다.
		const groundAgain = scene.findObject("ground");
		groundAgain.updateTerrainHeights(groundAgain.getTerrainData().raiseHeights({ x: 12, z: 8, radius: 4, strength: 2 }));
		const beforeLost = drawScene(scene);
		const extension = gl.getExtension("WEBGL_lose_context");
		const lost = new Promise((resolve) => canvas.addEventListener("webglcontextlost", (event) => {
			event.preventDefault();
			resolve();
		}, { once: true }));
		extension.loseContext();
		await lost;
		await new Promise((resolve) => setTimeout(resolve, 50));
		const restored = new Promise((resolve) => canvas.addEventListener("webglcontextrestored", resolve, { once: true }));
		extension.restoreContext();
		await restored;
		await scene.waitUntilReady();
		scene.getRenderer().setAsyncProgramBuild(false);
		const restoredDifferences = countDifferences(beforeLost, drawScene(scene));
		scene.destroy();
		return {
			handDifferences: handDifferences, toonDifferences: toonDifferences, coveredCount: coveredCount, roundTrip: roundTrip, editList: editList, isDataShared: isDataShared, heights: heights, edited: edited, parentedDifferences: parentedDifferences,
			prefabDifferences: prefabDifferences, nestedHeight: nestedHeight, errorList: errorList, keptDifferences: keptDifferences, restoredDifferences: restoredDifferences, errorCode: gl.getError(),
		};
	});
	checkEqual(terrained.handDifferences, 0, "손으로 지은 지형과 다른 화소");
	checkEqual(terrained.toonDifferences, 0, "손으로 지은 툰 지형과 다른 화소");
	check(terrained.coveredCount > 15000, "지형이 덮은 화소 " + terrained.coveredCount);
	checkEqual(terrained.roundTrip.join(), "0,true", "지형의 왕복");
	checkEqual(terrained.editList.join(), "0,0,0,0,0,0,0,0", "고친 지형과 새로 연 지형의 다른 화소");
	check(terrained.isDataShared, "같은 파일은 자료를 나눠 쓴다");
	checkNear(terrained.heights[0], 8, 1e-5, "붓으로 올린 높이");
	checkNear(terrained.heights[1], -0.5, 1e-5, "나눠 쓴 물체의 높이");
	check(terrained.heights[2], "상자도 자란다");
	checkNear(terrained.heights[3], 30, 1e-9, "지형의 상자의 왼쪽");
	checkEqual(terrained.edited.join(), "0,true,0,0", "붓으로 고친 지형");
	checkEqual(terrained.parentedDifferences, 0, "돌고 커진 부모의 지형");
	checkEqual(terrained.prefabDifferences, 0, "프리팹의 지형");
	checkNear(terrained.nestedHeight, 0.5, 1e-5, "프리팹 지형의 높이");
	["nothing.terrain", "지형 broken.terrain", "지형 maps/grass.png", "nothing.png", "텍스처 broken.terrain", "rotation 이 돌아 있다", "scale 이 1 이 아니다", "terrain 과 mesh", "tileSize", "terrain.file"].forEach((message, index) => check(terrained.errorList[index].includes(message), `${message}: ${terrained.errorList[index]}`));
	checkEqual(terrained.keptDifferences, 0, "거절한 뒤의 화면");
	checkEqual(terrained.restoredDifferences, 0, "되살린 지형");
	checkEqual(terrained.errorCode, 0, "GL 오류");

	//==============================================================================
	// 18. 뿌리기.
	//==============================================================================
	const planted = await runInPage(async () => {
		const { vanilla, canvas, gl, readBytes, readPixels, countDifferences, createScene, drawScene } = window.helpers;
		const { Camera3D, createCrossPlaneArrays, createGrassTuftArrays, DrawQueue3D, Foliage3D, FoliageData, LitMaterial, SkinnedModel, TerrainData, ToonRenderer, Vector3 } = vanilla;
		const FOX_PATH = "examples/ancientmountain/assets/fox.glb";
		const terrainData = TerrainData.create({ resolution: 65, width: 24, depth: 16 });
		terrainData.raiseHeights({ x: 12, z: 8, radius: 7, strength: 2 });
		const foliageData = FoliageData.create({ cellSize: 8 });
		foliageData.addType({ name: "Grass", levels: [{ source: "", endDistance: 18 }, { source: "", endDistance: 60 }], density: 3, minimumScale: 0.8, maximumScale: 1.4, windInfluence: 1, minimumTint: [0.8, 0.9, 0.7] });
		foliageData.addType({ name: "Fox", levels: [{ source: "", endDistance: 80 }], density: 0.05, minimumSpacing: 2, minimumScale: 0.01, maximumScale: 0.015, surfaceAlign: 1 });
		foliageData.scatter(0, { x: 12, z: 8, radius: 7, seed: 3 }, terrainData);
		foliageData.scatter(1, { x: 12, z: 8, radius: 7, seed: 5 }, terrainData);
		const fileTable = {
			"maps/ground.terrain": terrainData.writeBytes(), "maps/field.foliage": foliageData.writeBytes(), "broken.foliage": foliageData.writeBytes().slice(0, 90),
			"maps/fox.glb": new Uint8Array(await readBytes(FOX_PATH)), "broken.glb": new Uint8Array([1, 2, 3, 4]),
		};
		const readFile = async (path) => {
			if (fileTable[path] === undefined) {
				throw new Error("missing file " + path);
			}
			return fileTable[path].slice();
		};
		const foliage = {
			file: "maps/field.foliage", surface: "ground", wind: { direction: 0.5, strength: 0.4, speed: 1.5 },
			types: [
				{ levels: [{ mesh: { type: "grassTuft", bladeCount: 9, height: 0.7, bladeWidth: 0.06 } }, { mesh: { type: "crossPlane", width: 0.5, height: 0.6, segmentCount: 2, color: "#5a8038" }, material: "leaf" }] },
				{ levels: [{ model: "maps/fox.glb" }] },
			],
		};
		const createData = (values, data = {}) => ({
			kind: "scene3d", version: 1, colorSpace: "linear",
			cameras: [{ name: "main", fieldOfView: 0.8, farDistance: 100, eyePosition: [0, 9, 17], targetPosition: [0, 1, 0] }],
			light: { sunDirection: [-0.5, -1, -0.4], sunColor: [1, 0.95, 0.9], skyColor: [0.3, 0.35, 0.45], groundColor: [0.2, 0.18, 0.15] },
			materials: [{ name: "leaf", type: "lit", roughnessFactor: 0.9 }],
			objects: [{ name: "ground", position: [-12, 0.5, -8], isVisible: false, terrain: { file: "maps/ground.terrain" } }, { name: "field", position: [-12, 0.5, -8], foliage: foliage, ...values }], ...data,
		});
		const drawByHand = async () => {
			const renderer = new ToonRenderer(gl, { colorSpace: "linear" });
			renderer.setAsyncProgramBuild(false);
			renderer.getLightSet().getLightEnvironment().setLight([-0.5, -1, -0.4], [1, 0.95, 0.9], [0.3, 0.35, 0.45], [0.2, 0.18, 0.15]);
			const camera = new Camera3D();
			camera.setPerspective(0.8, 0.1, 100);
			camera.setAspectRatio(canvas.width / canvas.height);
			camera.lookAt([0, 9, 17], [0, 1, 0]);
			const model = await SkinnedModel.loadFromBytes(gl, fileTable["maps/fox.glb"].buffer.slice(0), null, "linear");
			model.applyPose([]);
			const field = new Foliage3D(renderer);
			field.setTypeLevels(0, [
				[{ mesh: renderer.createMesh(createGrassTuftArrays({ bladeCount: 9, height: 0.7, bladeWidth: 0.06 })), material: new LitMaterial() }],
				[{ mesh: renderer.createMesh(createCrossPlaneArrays({ width: 0.5, height: 0.6, segmentCount: 2, color: "#5a8038" })), material: new LitMaterial({ roughnessFactor: 0.9 }) }],
			]);
			field.setTypeLevels(1, [Foliage3D.createModelParts(renderer, model)]);
			field.setPosition(-12, 0.5, -8);
			field.setWind(foliage.wind);
			field.setTime(0.75);
			field.update(foliageData, camera);
			const queue = new DrawQueue3D();
			field.addToDrawQueue(queue);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, canvas.width, canvas.height);
			gl.disable(gl.SCISSOR_TEST);
			gl.depthMask(true);
			gl.colorMask(true, true, true, true);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
			queue.draw(renderer, camera);
			return readPixels();
		};
		const drawFresh = async (data) => {
			const fresh = await createScene(data, readFile);
			fresh.update(0.75);
			const pixels = drawScene(fresh);
			fresh.destroy();
			return pixels;
		};
		const scene = await createScene(createData({}), readFile);
		scene.update(0.75);
		const pixels = drawScene(scene);
		const text = scene.toJsonText();
		const handDifferences = countDifferences(pixels, await drawByHand());
		const coveredCount = countDifferences(pixels, new Uint8Array(pixels.length).map((value, index) => index % 4 === 3 ? 255 : 0));
		const reopened = await vanilla.Scene3D.createFromFiles(gl, text, readFile);
		reopened.getRenderer().setAsyncProgramBuild(false);
		reopened.update(0.75);
		const roundTrip = [countDifferences(pixels, drawScene(reopened)), reopened.toJsonText() === text];
		reopened.destroy();

		// 고친 화면은 처음부터 그렇게 적은 화면이다. (그림자를 드리우는 해까지)
		const shadow = { resolution: 512, strength: 0.8 };
		const field = scene.findObject("field");
		scene.setSettings("shadow", shadow);
		const editList = [];
		for (const changes of [
			{ wind: null }, { wind: { strength: 0.2 } }, { types: [foliage.types[1], foliage.types[0]] }, { types: [{ levels: [{ mesh: { type: "crossPlane" } }] }] }, { types: null }, foliage,
			{ types: [{ levels: [{ model: "maps/fox.glb", material: "leaf" }] }, { levels: [foliage.types[0].levels[0]] }] }, foliage,
		]) {
			await field.setSettings({ foliage: changes });
			const current = JSON.parse(scene.toJsonText()).objects[1].foliage;
			editList.push(countDifferences(drawScene(scene), await drawFresh(createData({ foliage: current }, { shadow: shadow }))));
		}
		await scene.setMaterialSettings("leaf", { baseColorFactor: [1, 0.2, 0.2] });
		editList.push(countDifferences(drawScene(scene), await drawFresh(createData({}, { shadow: shadow, materials: [{ name: "leaf", type: "lit", roughnessFactor: 0.9, baseColorFactor: [1, 0.2, 0.2] }] }))));
		await scene.setMaterialSettings("leaf", { baseColorFactor: null });
		await field.setSettings({ drawOptions: { castsShadow: false } });
		editList.push(countDifferences(drawScene(scene), await drawFresh(createData({ drawOptions: { castsShadow: false } }, { shadow: shadow }))));
		await field.setSettings({ drawOptions: null });
		scene.setSettings("shadow", null);
		editList.push(countDifferences(drawScene(scene), pixels));

		// 게임 중에 심고 지우고, 땅을 고친 뒤 붙이기.
		const data = field.getFoliageData();
		const boundsBefore = field.getBounds();
		const change = data.erase({ x: 12, z: 8, radius: 3 });
		data.scatter(0, { x: 3, z: 3, radius: 2, seed: 9 }, field.createFoliageSurface());
		field.updateFoliage();
		const editedPixels = drawScene(scene);
		const originalBytes = fileTable["maps/field.foliage"];
		fileTable["maps/field.foliage"] = data.writeBytes();
		const edited = [change !== null, countDifferences(editedPixels, pixels) > 100, countDifferences(editedPixels, await drawFresh(createData({}))), field.getBounds().minimum[0] < boundsBefore.minimum[0]];
		fileTable["maps/field.foliage"] = originalBytes;
		const ground = scene.findObject("ground");
		const readGaps = (object, surface) => {
			const current = object.getFoliageData();
			return current.findInstances(12, 8, 30).map((id) => {
				const position = current.getInstance(id).position;
				const point = surface(position.x, position.z, -1);
				return point !== null ? Math.abs(position.y - point.height) : 0;
			}).reduce((largest, value) => Math.max(largest, value), 0);
		};
		const region = ground.getTerrainData().raiseHeights({ x: 9, z: 8, radius: 4, strength: 3 });
		ground.updateTerrainHeights(region);
		const gapBefore = readGaps(field, field.createFoliageSurface());
		const snapChange = field.snapFoliage(region);
		const snapped = [gapBefore > 1, readGaps(field, field.createFoliageSurface()) < 1e-4, snapChange !== null, field.snapFoliage(null) === null, field.snapFoliage() === null];

		// 옮긴 지형, 돌고 커진 도형, 모형 위에 심기.
		fileTable["maps/empty.foliage"] = (() => {
			const empty = FoliageData.create();
			empty.addType({ density: 4 });
			return empty.writeBytes();
		})();
		const half = Math.SQRT1_2;
		await scene.addObjectList([
			{ name: "slope", mesh: { type: "box", width: 4, height: 1, depth: 4 }, position: [20, 2, 0], rotation: [0, 0, Math.sin(0.15), Math.cos(0.15)], scale: [1, 2, 1] },
			{ name: "onSlope", position: [18, 1, 0], foliage: { file: "maps/empty.foliage", surface: "slope", types: [foliage.types[0]] } },
			{ name: "shifted", position: [-10, 4, -7], foliage: { file: "maps/field.foliage", surface: "ground", types: foliage.types } },
			{ name: "statue", model: "maps/fox.glb", fit: { size: 4 }, position: [40, 0, 0] },
			{ name: "onStatue", foliage: { file: "maps/empty.foliage", surface: "statue" } },
			{ name: "nowhere", foliage: { file: "maps/empty.foliage" } },
		]);
		const slopeSurface = scene.findObject("onSlope").createFoliageSurface();
		const slopePoint = slopeSurface(2, 0, -1);
		const groundSurface = scene.findObject("shifted").createFoliageSurface();
		const statueSurface = scene.findObject("onStatue").createFoliageSurface();
		const statuePoint = statueSurface(40, 0, -1);
		const surfaces = [
			slopePoint.height - (1 + 1 / Math.cos(0.3)), slopePoint.normal.x + Math.sin(0.3), slopePoint.normal.y - Math.cos(0.3), slopeSurface(6, 0, -1) === null ? 0 : 1,
			groundSurface(4, 5, -1).height - (ground.readTerrainHeight(-6, -2) - 4), statuePoint !== null && statuePoint.height > 0.5 && statuePoint.normal.y > 0 ? 0 : 1, scene.findObject("nowhere").createFoliageSurface() === null ? 0 : 1,
		];
		scene.renameObject("slope", "hill");
		scene.renameMaterial("leaf", "blade");
		const surfaceName = scene.findObject("onSlope").getSettings().foliage.surface + " " + scene.findObject("onSlope").getSettings().foliage.types[0].levels[1].material;
		scene.renameMaterial("blade", "leaf");
		scene.removeObjectList(["hill", "onSlope", "shifted", "statue", "onStatue", "nowhere"]);

		// 광선으로 집기.
		const hit = field.getFoliage().raycast(field.getFoliageData(), Vector3.create(0, 9, 17), Vector3.create(0, -8, -17));

		// 프리팹은 제 폴더에서 경로를 풀고, 심는 면은 프리팹 안의 이름이다.
		const island = createData({}, {});
		fileTable["maps/island.scene3d.json"] = new TextEncoder().encode(JSON.stringify({ ...island, objects: island.objects.map((object) => ({ ...object, position: [0, 0, 0] })) }).replaceAll("maps/", ""));
		const nested = await createScene(createData({}, { objects: [{ name: "island", prefab: "maps/island.scene3d.json", position: [-12, 0.5, -8] }] }), readFile);
		nested.update(0.75);
		const prefabDifferences = countDifferences(pixels, drawScene(nested));
		const isPrefabSurface = nested.findObject("island/field").createFoliageSurface() !== null;
		nested.destroy();

		// 틀린 것은 거절되고 그대로다.
		const beforeError = drawScene(scene);
		const errorList = [];
		for (const changes of [
			{ foliage: { file: "nothing.foliage" } }, { foliage: { file: "broken.foliage" } }, { foliage: { file: "maps/ground.terrain" } }, { foliage: { types: [foliage.types[1], { levels: [{ model: "nothing.glb" }] }] } }, { foliage: { types: [{ levels: [{ model: "broken.glb" }] }] } },
			{ rotation: [0, half, 0, half] }, { mesh: { type: "box" } }, { foliage: { types: [{ levels: [{ model: "maps/fox.glb", material: "none" }] }] } },
		]) {
			try {
				await field.setSettings(changes);
				errorList.push("");
			}
			catch (error) {
				errorList.push(error.message);
			}
		}
		const keptDifferences = countDifferences(beforeError, drawScene(scene));

		// 컨텍스트를 잃어도 고친 것까지 돌아온다.
		const extension = gl.getExtension("WEBGL_lose_context");
		const lost = new Promise((resolve) => canvas.addEventListener("webglcontextlost", (event) => {
			event.preventDefault();
			resolve();
		}, { once: true }));
		extension.loseContext();
		await lost;
		await new Promise((resolve) => setTimeout(resolve, 50));
		const restored = new Promise((resolve) => canvas.addEventListener("webglcontextrestored", resolve, { once: true }));
		extension.restoreContext();
		await restored;
		await scene.waitUntilReady();
		scene.getRenderer().setAsyncProgramBuild(false);
		const restoredDifferences = countDifferences(beforeError, drawScene(scene));
		scene.destroy();
		return {
			handDifferences: handDifferences, coveredCount: coveredCount, roundTrip: roundTrip, editList: editList, edited: edited, snapped: snapped, surfaces: surfaces, surfaceName: surfaceName, isPicked: hit !== null, prefabDifferences: prefabDifferences,
			isPrefabSurface: isPrefabSurface, errorList: errorList, keptDifferences: keptDifferences, restoredDifferences: restoredDifferences, errorCode: gl.getError(),
		};
	});
	checkEqual(planted.handDifferences, 0, "손으로 지은 뿌리기와 다른 화소");
	check(planted.coveredCount > 5000, "뿌리기가 덮은 화소 " + planted.coveredCount);
	checkEqual(planted.roundTrip.join(), "0,true", "뿌리기의 왕복");
	checkEqual(planted.editList.join(), Array.from({ length: 11 }, () => 0).join(), "고친 뿌리기와 새로 연 뿌리기의 다른 화소");
	checkEqual(planted.edited.join(), "true,true,0,true", "게임 중에 심고 지운 것");
	checkEqual(planted.snapped.join(), "true,true,true,true,true", "땅에 다시 붙이기");
	planted.surfaces.forEach((value, index) => checkNear(value, 0, 1e-4, `심는 면 ${index}`));
	checkEqual(planted.surfaceName, "hill blade", "이름을 바꾸면 심는 면과 단계의 재질도 따라간다");
	check(planted.isPicked, "광선으로 하나를 집는다");
	checkEqual(planted.prefabDifferences, 0, "프리팹의 뿌리기");
	check(planted.isPrefabSurface, "프리팹 안의 심는 면");
	["nothing.foliage", "뿌리기 broken.foliage", "뿌리기 maps/ground.terrain", "nothing.glb", "broken.glb", "rotation 이 돌아 있다", "foliage 와 mesh", "none"].forEach((message, index) => check(planted.errorList[index].includes(message), `${message}: ${planted.errorList[index]}`));
	checkEqual(planted.keptDifferences, 0, "거절한 뒤의 화면");
	checkEqual(planted.restoredDifferences, 0, "되살린 뿌리기");
	checkEqual(planted.errorCode, 0, "GL 오류");

	//==============================================================================
	// 17. VRM 의 툰 재질.
	//==============================================================================
	const mtoon = await runInPage(async () => {
		const { vanilla, canvas, gl, readBytes, readPixels, countDifferences, createScene, drawScene } = window.helpers;
		const { Camera3D, DrawQueue3D, Matrix4, MtoonMaterialSet, SkinnedModel, ToonRenderer } = vanilla;
		const path = "examples/toonshading/assets/VRM1_Constraint_Twist_Sample.vrm";
		const createData = (object) => ({
			kind: "scene3d", version: 1, colorSpace: "linear",
			cameras: [{ name: "main", fieldOfView: 0.5, farDistance: 50, eyePosition: [0, 1.3, -2.6], targetPosition: [0, 1.1, 0] }],
			light: { sunDirection: [-0.4, -0.6, 1], sunColor: [1, 1, 1], skyColor: [0.3, 0.3, 0.35], groundColor: [0.3, 0.3, 0.35] }, environment: { backgroundColor: [0, 0, 0] },
			materials: [{ name: "skin", type: "toon", isMaterialFollowed: true }], objects: [{ name: "actor", model: path, ...object }],
		});
		// 적은 재질을 쓴 모형도 MToon 으로 읽은 모양이다. (꼭짓점 색을 읽지 않고 바깥선 껍데기가 있다)
		const drawFresh = async (object) => {
			const scene = await createScene(createData(object));
			const pixels = drawScene(scene);
			scene.destroy();
			return pixels;
		};
		const plain = await drawFresh({});
		const scene = await createScene(createData({ isMtoonFollowed: true }));
		const pixels = drawScene(scene);
		const text = scene.toJsonText();
		const actor = scene.findObject("actor");
		await actor.setSettings({ isMtoonFollowed: false });
		const offDifferences = countDifferences(plain, drawScene(scene));
		await actor.setSettings({ isMtoonFollowed: true });
		const onDifferences = countDifferences(pixels, drawScene(scene));
		await actor.setSettings({ material: "skin" });
		const overridden = [countDifferences(drawScene(scene), await drawFresh({ isMtoonFollowed: true, material: "skin" })), countDifferences(pixels, readPixels()) > 100];
		await actor.setSettings({ material: null });
		// 고친 빛을 바로 따라간다.
		await scene.setSettings("light", { sunColor: [0.2, 0.2, 0.2] });
		const dimData = createData({ isMtoonFollowed: true });
		dimData.light.sunColor = [0.2, 0.2, 0.2];
		const dimScene = await createScene(dimData);
		const dimDifferences = countDifferences(drawScene(scene), drawScene(dimScene));
		dimScene.destroy();
		scene.destroy();
		const foxPlain = await createScene({ ...createData({}), objects: [{ name: "fox", model: "examples/ancientmountain/assets/fox.glb", scale: [0.01, 0.01, 0.01] }] });
		const foxPixels = drawScene(foxPlain);
		await foxPlain.findObject("fox").setSettings({ isMtoonFollowed: true });
		const foxDifferences = countDifferences(foxPixels, drawScene(foxPlain));
		foxPlain.destroy();

		// 손으로 그리기.
		const renderer = new ToonRenderer(gl, { colorSpace: "linear" });
		renderer.setAsyncProgramBuild(false);
		renderer.getLightSet().getLightEnvironment().setLight([-0.4, -0.6, 1], [1, 1, 1], [0.3, 0.3, 0.35], [0.3, 0.3, 0.35]);
		const arrayBuffer = (await readBytes("/" + path)).buffer;
		const model = await SkinnedModel.loadFromBytes(gl, arrayBuffer, null, "linear", { isMtoonFollowed: true });
		const materialSet = await MtoonMaterialSet.loadForSkinnedModel(renderer, arrayBuffer);
		model.applyPose([]);
		materialSet.update(0);
		const camera = new Camera3D();
		camera.setPerspective(0.5, 0.1, 50);
		camera.setAspectRatio(canvas.width / canvas.height);
		camera.lookAt([0, 1.3, -2.6], [0, 1.1, 0]);
		const queue = new DrawQueue3D();
		queue.addSkinnedModel(model, Matrix4.createIdentity(), {}, materialSet.getDrawableOptionsList());
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.disable(gl.SCISSOR_TEST);
		gl.depthMask(true);
		gl.colorMask(true, true, true, true);
		gl.clearColor(0, 0, 0, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
		queue.draw(renderer, camera);
		return { handDifferences: countDifferences(pixels, readPixels()), isChanged: countDifferences(pixels, plain) > 1000, hasField: text.includes("isMtoonFollowed"), offDifferences: offDifferences, onDifferences: onDifferences, overridden: overridden, foxDifferences: foxDifferences, dimDifferences: dimDifferences, errorCode: gl.getError() };
	});
	checkEqual(mtoon.handDifferences, 0, "손으로 그린 MToon 과 다른 화소");
	check(mtoon.isChanged && mtoon.hasField, "MToon 을 켠 화면");
	checkEqual([mtoon.offDifferences, mtoon.onDifferences, mtoon.foxDifferences, mtoon.dimDifferences].join(), "0,0,0,0", "끄고 켜기, MToon 이 없는 모형, 고친 빛");
	checkEqual(mtoon.overridden.join(), "0,true", "적은 재질이 먼저");
	checkEqual(mtoon.errorCode, 0, "GL 오류");

	//==============================================================================
	// 19. 물체에 단 빛과 달린 카메라와 반사 프로브.
	//==============================================================================
	const lamped = await runInPage(async () => {
		const { countDifferences, createScene, drawScene, gl } = window.helpers;
		const halfTurn = [0, 1, 0, 0];
		const down = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
		const base = { kind: "scene3d", version: 1, light: { sunColor: [0.1, 0.1, 0.1], skyColor: [0.02, 0.02, 0.03], groundColor: [0, 0, 0] }, shadow: { atlas: { resolution: 512 } }, materials: [{ name: "mirror", metallicFactor: 1, roughnessFactor: 0.1 }] };
		const ground = { name: "ground", mesh: { type: "plane", width: 12, depth: 12 } };
		const ball = { name: "ball", mesh: { type: "sphere", radius: 0.5 }, material: "mirror", position: [0, 0.5, 1] };
		const lamp = { color: [1, 0.6, 0.2], intensity: 3, range: 6 };
		const spot = { color: [0.3, 0.5, 1], intensity: 8, range: 8, innerConeAngle: 0.2, outerConeAngle: 0.6, castsShadow: true };
		const probe = { name: "room", position: [0, 1, 0], minimum: [-6, -1, -6], maximum: [6, 5, 6], resolution: 32 };
		const createData = (extra, objects) => ({ ...base, ...extra, objects: [ground, ball, ...objects] });
		// 부모(반 바퀴 돌고 두 배) 밑의 빛과 카메라. 월드의 값은 손으로 셈했다.
		const data = createData({
			cameras: [{ name: "main", parent: "cart", eyePosition: [0, 1.5, -3], targetPosition: [0, 0, 0] }], reflectionProbes: [{ ...probe, parent: "cart", position: [0, 0.5, 0], minimum: [-6, -1.5, -6], maximum: [6, 4.5, 6] }],
		}, [
			{ name: "cart", rotation: halfTurn, scale: [2, 2, 2] }, { name: "lantern", parent: "cart", position: [1, 0.5, 0], light: { type: "point", ...lamp } }, { name: "beam", parent: "cart", position: [0, 2, 0], rotation: down, light: { type: "spot", ...spot } },
		]);
		const readLights = (scene) => scene.getRenderer().getLightSet().getLightEnvironment().getPointLights();
		const createWritten = (offset) => createData({
			light: { ...base.light, pointLights: [{ position: [-2 + offset, 1, 0], ...lamp }, { position: [offset, 4, 0], direction: [0, -1, 0], ...spot }] },
			cameras: [{ name: "main", eyePosition: [offset, 3, 6], targetPosition: [offset, 0, 0] }], reflectionProbes: [{ ...probe, position: [offset, 1, 0], minimum: [offset - 6, -1, -6], maximum: [offset + 6, 5, 6] }],
		}, []);
		const drawWritten = async (sceneData) => {
			const scene = await createScene(sceneData);
			const pixels = drawScene(scene);
			scene.destroy();
			return pixels;
		};
		const scene = await createScene(data);
		const pixels = drawScene(scene);
		const isLit = countDifferences(pixels, await drawWritten({ ...createWritten(0), light: base.light })) > 5000;
		const countList = [];
		const compare = (first, second) => {
			let maximum = 0;
			for (let index = 0; index < first.length; ++index) {
				maximum = Math.max(maximum, Math.abs(first[index] - second[index]));
			}
			countList.push(maximum);
		};
		compare(pixels, await drawWritten(createWritten(0)));
		// 부모를 옮기면 모두 따라간다.
		await scene.findObject("cart").setSettings({ position: [1, 0, 0] });
		const movedPixels = drawScene(scene);
		compare(movedPixels, await drawWritten(createWritten(1)));
		const text = scene.toJsonText();
		const copy = await createScene(text);
		compare(movedPixels, drawScene(copy));
		copy.destroy();
		// 숨기면 꺼지고, light 구역을 고쳐도 남고, 값을 고치면 바로 걸린다.
		const noteList = [readLights(scene).length];
		await scene.findObject("cart").setSettings({ isVisible: false });
		noteList.push(readLights(scene).length);
		await scene.findObject("cart").setSettings({ isVisible: null });
		await scene.setSettings("light", { pointLights: [{ position: [0, 9, 0], intensity: 0 }] });
		noteList.push(readLights(scene).map((light) => light.intensity).join("+"));
		await scene.setSettings("light", { pointLights: null });
		await scene.findObject("lantern").setSettings({ light: { intensity: 5 } });
		noteList.push(readLights(scene).map((light) => light.intensity).join("+"));
		await scene.findObject("lantern").setSettings({ light: { intensity: 3 } });
		compare(movedPixels, drawScene(scene));
		// 이름 바꾸기.
		scene.renameObject("cart", "wagon");
		noteList.push([scene.getCameraSettings("main").parent, scene.getSettings("reflectionProbes")[0].parent, scene.findObject("lantern").getSettings().parent].join("+"));
		compare(movedPixels, drawScene(scene));
		// 컨텍스트 잃음.
		const extension = gl.getExtension("WEBGL_lose_context");
		const waitForEvent = (name) => new Promise((resolve) => gl.canvas.addEventListener(name, resolve, { once: true }));
		const lostPromise = waitForEvent("webglcontextlost");
		extension.loseContext();
		await lostPromise;
		await new Promise((resolve) => setTimeout(resolve, 50));
		const restoredPromise = waitForEvent("webglcontextrestored");
		extension.restoreContext();
		await restoredPromise;
		await scene.waitUntilReady();
		scene.getRenderer().setAsyncProgramBuild(false);
		compare(movedPixels, drawScene(scene));
		// 카메라 맞추기는 부모의 좌표로 적는다.
		scene.fitCamera("ball", 1.2);
		drawScene(scene);
		const target = scene.getCamera().getTargetPosition();
		noteList.push([target.x, target.y, target.z].map((value) => value.toFixed(3)).join("+"), scene.getCameraSettings("main").targetPosition.map((value) => (value + 0).toFixed(3)).join("+"));
		// 빼면 달린 것도 빠진다.
		scene.removeObject("wagon");
		noteList.push([scene.getObjectNameList().join("+"), String(scene.getCameraSettings("main")), JSON.stringify(scene.getSettings("reflectionProbes")), readLights(scene).length].join("/"));
		// 프리팹마다 하나씩.
		const prefabData = { kind: "scene3d", version: 1, objects: [{ name: "pole", mesh: { type: "box" } }, { name: "bulb", parent: "pole", position: [0, 1, 0], light: lamp }] };
		const prefabScene = await createScene(createData({}, [{ name: "left", prefab: "lamp.scene3d.json", position: [-2, 0, 0] }, { name: "right", prefab: "lamp.scene3d.json", position: [2, 0, 0] }]), async () => new TextEncoder().encode(JSON.stringify(prefabData)));
		noteList.push(readLights(prefabScene).map((light) => light.position.join(":")).join("+"), prefabScene.findObject("right/bulb").getSettings().light.intensity);
		const errorList = [];
		for (const task of [() => prefabScene.setCameraSettings("a", { parent: "nothing" }), () => prefabScene.setCameraSettings("a", { parent: "left/bulb" }), () => prefabScene.setSettings("reflectionProbes", [{ parent: "nothing" }]), () => prefabScene.findObject("ball").setSettings({ light: { type: "area" } })]) {
			try {
				await task();
				errorList.push("");
			}
			catch (error) {
				errorList.push(error.message);
			}
		}
		prefabScene.destroy();
		scene.destroy();
		return { isLit: isLit, counts: countList.join(), notes: noteList, errorList: errorList, errorCode: gl.getError() };
	});
	check(lamped.isLit, "물체에 단 빛이 비춘다");
	checkEqual(lamped.counts, "0,0,0,0,0,0", "달린 것과 월드 값의 화면");
	checkEqual(lamped.notes.join(" "), "2 0 0+3+8 5+8 wagon+wagon+wagon 0.000+0.500+1.000 0.500+0.250+-0.500 ground+ball/null/null/0 -2:1:0+2:1:0 3", "달린 것의 값");
	["부모 \"nothing\"", "부모 \"left/bulb\"", "부모 \"nothing\"", "light.type"].forEach((word, index) => check(lamped.errorList[index].includes(word), `${word}: ${lamped.errorList[index]}`));
	checkEqual(lamped.errorCode, 0, "GL 오류");
}
finally {
	await browser.close();
	server.close();
}

finish("3D 씬");

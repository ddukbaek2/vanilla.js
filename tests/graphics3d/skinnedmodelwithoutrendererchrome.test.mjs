//==============================================================================
// 렌더러 없이 읽은 스킨 모형과, 벡터와 배열을 둘 다 받는 3D 함수의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/skinnedmodelwithoutrendererchrome.test.mjs)
// - 러스트 판 짝: tests/skinnedmodelwithoutrenderer.rs. (같은 장면, 같은 검사)
// - 헤드리스 크롬(창을 띄우지 않는다, 소리 끔)의 160 x 120 캔버스에 예제 ancientmountain 의 fox.glb (걷기 0.4 초)와 mannequin.fbx 를 그린다.
//   렌더러를 주고 읽은 것과 렌더러 없이 읽은 것을 공통 길 둘(ToonRenderer.drawSkinnedModel, 그림자를 받는 땅과 함께 DrawQueue3D.addSkinnedModel)과
//   옛 렌더러 둘(SkinnedModelRenderer, HumanSkinRenderer)로 그려 바이트까지 같은지 본다. 주소로 읽기와 바이트로 읽기 모두 본다.
// - 자산 캐시: 렌더러 없이 읽은 뒤 렌더러로 읽거나 그 반대거나 함께 읽어도 받기와 올리기가 한 번이고 자산 하나를 나눠 쓴다.
// - 컨텍스트를 잃었다가 되살리면 앞에 올린 자산을 나눠 쓰지 않고 새로 올려 같은 그림을 그린다.
// - 그림자 행렬 셋, 카메라, 장면 빛, 절차 하늘, 프로브가 Vector3 와 [x, y, z] 배열에 같은 값을 내고, 둘 다 아니면 무엇을 받는지 적은 오류를 던진다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
		response.end("<!doctype html><title>skinnedmodelwithoutrenderer</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const System = globalThis;
		const {
			Camera3D, createBoxGeometry, createOffsetViewMatrix, createReflectionMatrix, DrawQueue3D, HumanSkinRenderer, LightEnvironment, LightProbeGroup, LodGroup, Matrix4, MeshBuilder, ProceduralSky, ReflectionProbeGroup, ShadowMap, SkinnedModel, SkinnedModelAsset, SkinnedModelRenderer, ToonRenderer, Vector3,
		} = await import("/import.js");
		const width = 160;
		const height = 120;
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const outcome = { errors: [], modelList: [], cache: {}, vector: {}, messages: {} };
		const FOX_URL = "/examples/ancientmountain/assets/fox.glb";
		const MANNEQUIN_URL = "/examples/ancientmountain/assets/mannequin.fbx";
		const readBytes = async (fileUrl) => await (await fetch(fileUrl)).arrayBuffer();

		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] || first[index + 3] !== second[index + 3]) {
					count++;
				}
			}
			return count;
		};
		// 바탕색이 아닌 화소 수. (바탕 (41, 51, 66))
		const countLit = (pixels) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				if (pixels[index] !== 41 || pixels[index + 1] !== 51 || pixels[index + 2] !== 66) {
					count++;
				}
			}
			return count;
		};

		// 그리는 길 넷. (컨텍스트마다 렌더러를 짓는다, 카메라는 파일마다)
		const createStage = () => {
			const toonRenderer = new ToonRenderer(gl);
			toonRenderer.setLight([-0.45, -0.76, -0.47], [1, 0.95, 0.9], [0.35, 0.4, 0.5], [0.2, 0.2, 0.15]);
			const groundBuilder = new MeshBuilder();
			groundBuilder.addPart(createBoxGeometry(400, 2, 400), Matrix4.createTranslation(0, -1, 0), "#a0b0a0", { hasOutline: false });
			return { toonRenderer, ground: toonRenderer.createMesh(groundBuilder.readArrays()), shadowMap: new ShadowMap(gl, 512), skinnedModelRenderer: new SkinnedModelRenderer(gl), humanSkinRenderer: new HumanSkinRenderer(gl) };
		};
		const clearCanvas = () => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.enable(gl.DEPTH_TEST);
			gl.disable(gl.CULL_FACE);
			gl.clearColor(0.16, 0.2, 0.26, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		};
		const readPixels = () => {
			const pixels = new System.Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			outcome.errors.push(gl.getError());
			return pixels;
		};
		const drawAll = (stage, model, file) => {
			const { eye, target } = file;
			const modelMatrix = Matrix4.createScale(file.scale, file.scale, file.scale);
			const camera = new Camera3D();
			camera.setPerspective(System.Math.PI / 3, 1, 2000);
			camera.setAspectRatio(width / height);
			camera.lookAt(eye, target);
			const viewProjectionElements = camera.getViewProjectionMatrix().getElements();
			const modelElements = modelMatrix.getElements();
			const pictures = {};
			const { toonRenderer, ground, shadowMap, skinnedModelRenderer, humanSkinRenderer } = stage;

			toonRenderer.setShadow(null);
			clearCanvas();
			toonRenderer.beginFrameWithMatrices(camera.getViewMatrix(), camera.getProjectionMatrix());
			toonRenderer.drawSkinnedModel(model, modelMatrix);
			toonRenderer.endFrame();
			pictures.direct = readPixels();

			shadowMap.updateLightMatrix(target, toonRenderer.getSunDirection(), 200, 1, 800);
			toonRenderer.setShadow(shadowMap, 0.8);
			const queue = new DrawQueue3D();
			queue.addMesh(ground, Matrix4.createIdentity());
			queue.addSkinnedModel(model, modelMatrix);
			queue.drawShadows(toonRenderer, shadowMap);
			clearCanvas();
			queue.draw(toonRenderer, camera);
			pictures.queue = readPixels();

			clearCanvas();
			skinnedModelRenderer.setSunDirection(0.45, 0.76, 0.47);
			skinnedModelRenderer.setFogRange(300, 800);
			skinnedModelRenderer.draw(model, viewProjectionElements, modelElements, ...eye);
			pictures.skinned = readPixels();

			clearCanvas();
			humanSkinRenderer.draw(model, viewProjectionElements, modelElements, ...eye);
			pictures.human = readPixels();
			return pictures;
		};
		const poseModel = (model, animationName) => {
			if (animationName !== null) {
				model.playAnimation(animationName, 0);
			}
			model.update(0.4);
			return model;
		};
		const compare = (first, second) => System.Object.fromEntries(System.Object.keys(first).map((name) => [name, countDifferent(first[name], second[name])]));

		// 1. 렌더러를 주고 읽은 것과 렌더러 없이 읽은 것. (주소와 바이트, GLB 와 FBX, 캐시를 비워 저마다 따로 올린다)
		const stage = createStage();
		const fileList = [
			{ name: "fox.glb", url: FOX_URL, animationName: "Walk", scale: 1, eye: [110, 50, 60], target: [0, 40, 0], loadFromUrl: SkinnedModel.loadFromUrl, loadFromBytes: SkinnedModel.loadFromBytes },
			{ name: "mannequin.fbx", url: MANNEQUIN_URL, animationName: null, scale: 50, eye: [70, 60, 100], target: [0, 45, 0], loadFromUrl: SkinnedModel.loadFromFbxUrl, loadFromBytes: SkinnedModel.loadFromFbxBytes },
		];
		let foxPictures = null;
		for (const file of fileList) {
			SkinnedModelAsset.clearCache();
			const givenModel = poseModel(await file.loadFromUrl(gl, file.url, stage.skinnedModelRenderer), file.animationName);
			SkinnedModelAsset.clearCache();
			const plainModel = poseModel(await file.loadFromUrl(gl, file.url), file.animationName);
			const plainBytesModel = poseModel(await file.loadFromBytes(gl, await readBytes(file.url)), file.animationName);
			const givenPictures = drawAll(stage, givenModel, file);
			const plainPictures = drawAll(stage, plainModel, file);
			const plainBytesPictures = drawAll(stage, plainBytesModel, file);
			outcome.modelList.push({
				name: file.name,
				isSeparateAsset: givenModel.getAsset() !== plainModel.getAsset() && plainBytesModel.getAsset() !== plainModel.getAsset(),
				isGivenProgram: givenModel.getShaderProgram() === stage.skinnedModelRenderer.getShaderProgram(),
				isPlainProgramNull: plainModel.getShaderProgram() === null && plainModel.getAsset().getShaderProgram() === null && plainBytesModel.getSharedMaterial(0).getShaderProgram() === null,
				gpuByteCounts: [givenModel, plainModel, plainBytesModel].map((model) => model.getAsset().getGpuByteCount()),
				lit: System.Object.fromEntries(System.Object.entries(givenPictures).map(([name, pixels]) => [name, countLit(pixels)])),
				plainVsGiven: compare(plainPictures, givenPictures),
				plainBytesVsGiven: compare(plainBytesPictures, givenPictures),
			});
			if (foxPictures === null) {
				foxPictures = givenPictures;
			}
			plainBytesModel.destroy();
			plainModel.destroy();
			givenModel.destroy();
		}

		// 2. 자산 나눠 쓰기. (받은 수는 fetch, 올린 수는 createVertexArray 로 센다)
		let fetchCount = 0;
		let vertexArrayCount = 0;
		const originalFetch = System.fetch;
		System.fetch = (...argumentList) => {
			fetchCount += 1;
			return originalFetch(...argumentList);
		};
		const originalCreateVertexArray = gl.createVertexArray;
		gl.createVertexArray = function () {
			vertexArrayCount += 1;
			return originalCreateVertexArray.call(gl);
		};
		const readCounts = () => {
			const counts = [fetchCount, vertexArrayCount];
			fetchCount = 0;
			vertexArrayCount = 0;
			return counts;
		};
		const skinnedProgram = stage.skinnedModelRenderer.getShaderProgram();
		SkinnedModelAsset.clearCache();
		const plainFirst = await SkinnedModel.loadFromUrl(gl, FOX_URL);
		const singleCounts = readCounts();
		const givenSecond = await SkinnedModel.loadFromUrl(gl, FOX_URL, stage.skinnedModelRenderer);
		const plainThird = await SkinnedModel.loadFromUrl(gl, FOX_URL);
		outcome.cache.plainThenGiven = {
			singleCounts,
			moreCounts: readCounts(),
			isShared: plainFirst.getAsset() === givenSecond.getAsset() && plainThird.getAsset() === givenSecond.getAsset(),
			isProgramAdopted: givenSecond.getShaderProgram() === skinnedProgram && givenSecond.getSharedMaterial(0).getShaderProgram() === skinnedProgram && givenSecond.getAsset().getShaderProgram() === skinnedProgram,
			cachedCount: SkinnedModelAsset.getCachedCount(),
		};
		[plainFirst, givenSecond, plainThird].forEach((model) => model.destroy());
		outcome.cache.isReleased = SkinnedModelAsset.getCachedCount() === 0;

		readCounts();
		const givenFirst = await SkinnedModel.loadFromUrl(gl, FOX_URL, stage.skinnedModelRenderer);
		const plainSecond = await SkinnedModel.loadFromUrl(gl, FOX_URL);
		outcome.cache.givenThenPlain = { counts: readCounts(), isShared: givenFirst.getAsset() === plainSecond.getAsset() };
		[givenFirst, plainSecond].forEach((model) => model.destroy());

		readCounts();
		const togetherList = await System.Promise.all([
			SkinnedModel.loadFromUrl(gl, FOX_URL),
			SkinnedModel.loadFromUrl(gl, FOX_URL, stage.skinnedModelRenderer),
			SkinnedModel.loadFromUrl(gl, FOX_URL.replace("/assets/", "/./assets/")),
			SkinnedModel.loadFromUrl(gl, FOX_URL),
		]);
		outcome.cache.together = { counts: readCounts(), assetCount: new System.Set(togetherList.map((model) => model.getAsset())).size, isGivenProgram: togetherList[1].getSharedMaterial(0).getShaderProgram() === skinnedProgram };
		togetherList.forEach((model) => model.destroy());

		// 렌더러 둘과 렌더러 없이. (렌더러마다의 자산은 전처럼 따로, 렌더러 없이는 먼저 넣은 것)
		const firstRendererModel = await SkinnedModel.loadFromUrl(gl, FOX_URL, stage.humanSkinRenderer);
		const secondRendererModel = await SkinnedModel.loadFromUrl(gl, FOX_URL, stage.skinnedModelRenderer);
		const anyRendererModel = await SkinnedModel.loadFromUrl(gl, FOX_URL);
		outcome.cache.twoRenderers = { isSeparate: firstRendererModel.getAsset() !== secondRendererModel.getAsset(), isEarliest: anyRendererModel.getAsset() === firstRendererModel.getAsset(), isFoundByNull: SkinnedModelAsset.find(FOX_URL) === firstRendererModel.getAsset() && SkinnedModelAsset.find(FOX_URL, null, gl) === firstRendererModel.getAsset() };
		[firstRendererModel, secondRendererModel, anyRendererModel].forEach((model) => model.destroy());

		// 다른 캔버스의 컨텍스트와는 나누지 않는다.
		const otherGl = document.createElement("canvas").getContext("webgl2");
		const hereModel = await SkinnedModel.loadFromUrl(gl, FOX_URL);
		const thereModel = await SkinnedModel.loadFromUrl(otherGl, FOX_URL);
		outcome.cache.isContextSeparate = hereModel.getAsset() !== thereModel.getAsset() && thereModel.getAsset().getWebGL2RenderingContext() === otherGl;
		[hereModel, thereModel].forEach((model) => model.destroy());

		// 렌더링 컨텍스트만 주고 지어 읽은 서술을 올리기.
		const chunks = SkinnedModel.readGlbChunks(await readBytes(FOX_URL));
		const ownModel = SkinnedModel.createWithoutShaderProgram(gl);
		await ownModel.parseContent(chunks.json, chunks.binaryBuffer);
		outcome.cache.isOwnUploaded = ownModel.getDrawableList().length === 1 && ownModel.getAsset() !== null;
		ownModel.destroy();
		const readMessage = async (callback) => {
			try {
				await callback();
				return "";
			}
			catch (error) {
				return error.message;
			}
		};
		outcome.messages.upload = await readMessage(() => SkinnedModel.createWithoutShaderProgram().parseContent(chunks.json, chunks.binaryBuffer));
		gl.createVertexArray = originalCreateVertexArray;
		System.fetch = originalFetch;

		// 3. 벡터와 배열. (같은 값을 내는지, 행렬은 칸마다 비트까지)
		const isSame = (first, second) => System.JSON.stringify(first) === System.JSON.stringify(second);
		const readShadow = (convert, focusStep) => {
			const shadowMap = new ShadowMap(gl, 256);
			shadowMap.setFocusStep(focusStep);
			shadowMap.updateLightMatrix(convert([12.3, 1.7, -4.9]), convert([-0.4, -1, -0.3]), 30, 0.5, 200);
			shadowMap.updateCharacterLightMatrix(convert([2.1, 0.9, 1.3]), convert([-0.2, -1, 0.35]), 1.2, 0.1, 20);
			const values = [System.Array.from(shadowMap.getLightViewProjectionMatrix().getElements()), System.Array.from(shadowMap.getCharacterLightViewProjectionMatrix().getElements()), shadowMap.getFocusPosition(), shadowMap.getCharacterFocusPosition()];
			shadowMap.fitCharacterLightMatrix([{ center: convert([0, 0.9, 0]), radius: 1 }, { center: convert([1.5, 0.9, 0.4]), radius: 1 }], convert([-0.4, -1, -0.3]));
			values.push(System.Array.from(shadowMap.getCharacterLightViewProjectionMatrix().getElements()), shadowMap.getCharacterFocusPosition());
			shadowMap.destroy();
			return values;
		};
		const toVector = (values) => Vector3.from(values);
		const toArray = (values) => values;
		outcome.vector.isShadowSame = isSame(readShadow(toVector, 0), readShadow(toArray, 0)) && isSame(readShadow(toVector, 0.5), readShadow(toArray, 0.5));
		outcome.vector.shadowElements = readShadow(toArray, 0)[0];
		const readScene = (convert) => {
			const camera = new Camera3D();
			camera.setPerspective(0.9, 0.1, 100);
			camera.lookAt(convert([1, 2, 5]), convert([0, 1, 0]), convert([0.1, 1, 0]));
			camera.setViewOffset(convert([0.1, 0, 0]), convert([0.02, 0.01, 0]));
			camera.fitClipDistances(convert([0, 1, -3]), 4);
			const lightEnvironment = new LightEnvironment();
			lightEnvironment.setLight(convert([-0.4, -1, -0.3]), [1, 1, 1], [0.3, 0.3, 0.4], [0.1, 0.1, 0.1]);
			lightEnvironment.setFillLight(convert([0.5, -0.2, 0.6]), [0.1, 0.1, 0.2]);
			lightEnvironment.setPointLights([{ position: convert([0, 3, 0]), direction: convert([0, -1, 0.5]) }]);
			const sky = new ProceduralSky();
			sky.setSunDirection(convert([-0.8, -0.3, 0.2]));
			const toonRenderer = stage.toonRenderer;
			toonRenderer.setSunDirection(convert([-0.1, -1, 0.2]));
			const probeGroup = new ReflectionProbeGroup(gl);
			const probe = probeGroup.addProbe({ position: convert([0, 1.5, 0]), minimum: convert([4, 3, 4]), maximum: convert([-4, 0, -4]) });
			const lightProbes = new LightProbeGroup({ minimum: convert([-2, 0, -2]), maximum: convert([2, 2, 2]), spacing: convert([1, 2, 1]) });
			const values = [
				System.Array.from(camera.getViewProjectionMatrix().getElements()), camera.getNearDistance(), camera.getFarDistance(),
				System.Array.from(Matrix4.createLookAt(convert([1, 2, 5]), convert([0, 1, 0]), convert([0, 1, 0])).getElements()),
				System.Array.from(createOffsetViewMatrix(Matrix4.createIdentity(), convert([0.1, 0.2, 0.3]), convert([0.02, 0, 0.1])).getElements()),
				System.Array.from(createReflectionMatrix(convert([0, 0.5, 0]), convert([0, 2, 0.5])).getElements()),
				LodGroup.calculateScreenRelativeHeight(camera, convert([0, 0, -6]), 1),
				lightEnvironment.getSunDirection(), lightEnvironment.getFillLight(), lightEnvironment.getPointLights(), sky.getSunDirection(), sky.readRadiance(convert([0, 0.6, 0.8]), true), toonRenderer.getSunDirection(),
				probe.getOptions(), lightProbes.getProbeCount(), lightProbes.getSpacing(), lightProbes.readHarmonics(convert([0, 1, 0])),
			];
			probeGroup.destroy();
			return values;
		};
		const vectorScene = readScene(toVector);
		outcome.vector.differentList = readScene(toArray).map((value, index) => isSame(value, vectorScene[index]) ? -1 : index).filter((index) => index >= 0);
		outcome.vector.hasEmpty = System.JSON.stringify(vectorScene.slice(0, -1)).includes("null,null");
		outcome.vector.sunDirection = vectorScene[7];
		// 해의 방향: 두 함수는 서로 부호가 반대다.
		stage.skinnedModelRenderer.setSunDirection(0.4, 1, 0.3);
		outcome.vector.isOpposite = isSame(stage.skinnedModelRenderer.getLightEnvironment().getSunDirection(), [-0.4, -1, -0.3]);
		const shadowMap = new ShadowMap(gl, 64);
		outcome.messages.direction = await readMessage(() => shadowMap.updateLightMatrix([0, 0, 0], [0, -1], 1, 0.1, 10));
		outcome.messages.focus = await readMessage(() => shadowMap.updateLightMatrix(undefined, [0, -1, 0], 1, 0.1, 10));
		outcome.messages.light = await readMessage(() => new LightEnvironment().setSunDirection(5));

		// 4. 컨텍스트를 잃었다가 되살린 뒤. (렌더러 없이 다시 읽으면 새로 올린다)
		const lostModel = await SkinnedModel.loadFromUrl(gl, FOX_URL);
		const isSharedBefore = (await SkinnedModel.loadFromUrl(gl, FOX_URL)).getAsset() === lostModel.getAsset();
		const loseContext = gl.getExtension("WEBGL_lose_context");
		const waitEvent = (name) => new System.Promise((resolve) => {
			canvas.addEventListener(name, (event) => {
				event.preventDefault();
				resolve();
			}, { once: true });
		});
		outcome.errors.push(gl.getError());
		const lostPromise = waitEvent("webglcontextlost");
		loseContext.loseContext();
		await lostPromise;
		await new System.Promise((resolve) => setTimeout(resolve, 0));
		const restoredPromise = waitEvent("webglcontextrestored");
		loseContext.restoreContext();
		await restoredPromise;
		gl.getError();
		const restoredStage = createStage();
		const restoredModel = poseModel(await SkinnedModel.loadFromUrl(gl, FOX_URL), "Walk");
		const restoredPictures = drawAll(restoredStage, restoredModel, fileList[0]);
		outcome.restored = { isSharedBefore, isNewAsset: restoredModel.getAsset() !== lostModel.getAsset(), difference: compare(restoredPictures, foxPictures) };
		return outcome;
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

System.console.log(JSON.stringify(result));
check(result.errors.every((error) => error === 0), "GL 오류 없음 (" + result.errors + ")");
for (const model of result.modelList) {
	check(model.isSeparateAsset, model.name + ": 견주는 셋이 저마다 따로 올린 자산");
	check(model.isGivenProgram && model.isPlainProgramNull, model.name + ": 준 렌더러의 프로그램을 쥐고, 렌더러 없이 읽으면 null");
	check(model.gpuByteCounts.every((byteCount) => byteCount === model.gpuByteCounts[0] && byteCount > 0), model.name + ": 올린 바이트가 같음 (" + model.gpuByteCounts + ")");
	for (const [name, litCount] of Object.entries(model.lit)) {
		check(litCount > 500, model.name + " " + name + ": 그려짐 (" + litCount + ")");
		check(model.plainVsGiven[name] === 0, model.name + " " + name + ": 주소로 렌더러 없이 읽은 것이 바이트까지 같음 (다른 화소 " + model.plainVsGiven[name] + ")");
		check(model.plainBytesVsGiven[name] === 0, model.name + " " + name + ": 바이트로 렌더러 없이 읽은 것이 바이트까지 같음 (다른 화소 " + model.plainBytesVsGiven[name] + ")");
	}
}
const cache = result.cache;
check(cache.plainThenGiven.singleCounts[0] === 1 && cache.plainThenGiven.singleCounts[1] === 1, "처음은 받기와 올리기 한 번 (" + cache.plainThenGiven.singleCounts + ")");
check(cache.plainThenGiven.moreCounts[0] === 0 && cache.plainThenGiven.moreCounts[1] === 0, "렌더러 없이 읽은 뒤 렌더러로 읽어도 다시 받거나 올리지 않음 (" + cache.plainThenGiven.moreCounts + ")");
check(cache.plainThenGiven.isShared && cache.plainThenGiven.isProgramAdopted && cache.plainThenGiven.cachedCount === 1, "자산 하나를 나눠 쓰고 머티리얼이 그 렌더러의 프로그램을 참조함");
check(cache.isReleased, "마지막 모델을 지우면 캐시에서 빠짐");
check(cache.givenThenPlain.counts[0] === 1 && cache.givenThenPlain.counts[1] === 1 && cache.givenThenPlain.isShared, "렌더러로 읽은 뒤 렌더러 없이 읽어도 나눠 씀 (" + cache.givenThenPlain.counts + ")");
check(cache.together.counts[0] === 1 && cache.together.counts[1] === 1 && cache.together.assetCount === 1 && cache.together.isGivenProgram, "함께 읽어도 받기와 올리기 한 번 (" + cache.together.counts + ", 자산 " + cache.together.assetCount + ")");
check(cache.twoRenderers.isSeparate && cache.twoRenderers.isEarliest && cache.twoRenderers.isFoundByNull, "렌더러마다의 자산은 전처럼 따로, 렌더러 없이는 먼저 넣은 것");
check(cache.isContextSeparate, "다른 컨텍스트와는 나누지 않음");
check(cache.isOwnUploaded, "createWithoutShaderProgram(컨텍스트)로 지은 모델에 올림");
check(result.messages.upload.includes("no rendering context"), "컨텍스트 없이 올리면 오류 (" + result.messages.upload + ")");
check(result.vector.isShadowSame, "그림자 행렬 셋이 Vector3 와 배열에 같음");
// 러스트 판 시험의 SHADOW_ELEMENTS 와 같은 값. (초점 [12.3, 1.7, -4.9], 방향 [-0.4, -1, -0.3], 덮기 30, 0.5 ~ 200, 해상도 256)
const SHADOW_ELEMENTS = [0.020000001415610313, -0.023851394653320312, -0.0035866755060851574, 0, 0, 0.01490712072700262, -0.008966688066720963, 0, -0.0266666691750288, -0.017888544127345085, -0.0026900065131485462, 0, -0.3750000298023224, 0.1796875149011612, 0.046178463846445084, 1];
check(result.vector.shadowElements.every((value, index) => Math.abs(value - SHADOW_ELEMENTS[index]) < 1e-6), "그림자 행렬이 러스트 판과 같은 값 (" + result.vector.shadowElements + ")");
check(result.vector.differentList.length === 0, "카메라, 빛, 하늘, 프로브가 Vector3 와 배열에 같음 (다른 것 " + result.vector.differentList + ")");
check(!result.vector.hasEmpty && result.vector.sunDirection.join() === "-0.4,-1,-0.3", "벡터로 준 값이 그대로 담김 (" + result.vector.sunDirection + ")");
check(result.vector.isOpposite, "SkinnedModelRenderer.setSunDirection 은 장면 빛과 부호가 반대");
for (const name of ["direction", "focus", "light"]) {
	check(result.messages[name].includes("expected a Vector3 or an [x, y, z] array"), "무엇을 받는지 적은 오류 " + name + " (" + result.messages[name] + ")");
}
check(result.restored.isSharedBefore && result.restored.isNewAsset, "컨텍스트를 되살린 뒤에는 새 자산");
check(Object.values(result.restored.difference).every((count) => count === 0), "되살린 뒤에도 같은 그림 (" + JSON.stringify(result.restored.difference) + ")");
System.console.log("skinnedmodelwithoutrenderer 시험 " + checkCount + " 개 통과");

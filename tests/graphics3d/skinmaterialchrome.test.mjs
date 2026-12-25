//==============================================================================
// 사람 피부 재질(SkinMaterial)과 표면 아래 흐림의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/skinmaterialchrome.test.mjs [--image <png 경로>])
// - 160 x 120 의 RGBA16F 판에 HDR 출력(선형 값 그대로)으로 그린다. 카메라는 위에서 곧게 내려다보는 직교(화소 하나가 월드 0.05)이고, 표면 아래 흐림만 원근 후처리 씬 판에서 본다.
// - 1. 피부의 해: 두 로브 GGX 와 확산을 CPU 로 셈한 값과 견준다. (해 방향 둘, 빛 꼴 둘, 상대 차이 1.5% 안)
// - 2. 툰, Lit, 피부가 같은 그림자: 같은 바닥을 재질 셋으로 그려 그림자가 진 화소가 같다. 점광의 닿는 끝(range)도 같다.
// - 3. 간접광: 사방이 같은 빛(하늘과 땅이 같은 반구, 고른 환경맵) 아래 흰 피부는 그 빛, 흰 Lit 과 같은 밝기다. 안개는 끝 거리에서 안개 색이다.
// - 4. 머리카락: 바탕 알파로 자르고, 옅은 가장자리는 getFringeMaterial 이 섞고, 그림자도 잘린다. 흔들림은 몸과 그림자를 같이 옮기고 0 이면 바이트까지 그대로다.
// - 5. 눈, 차폐, 유체: 동공이 공막보다 어둡고, 차폐는 바탕을 짙기만큼 어둡게 하고, 유체는 더하기만 한다.
// - 6. 표면 아래 흐림: 피부가 아닌 화소는 바이트까지 그대로, 피부의 빛은 옮겨질 뿐 합이 같고, 그늘 쪽으로 빨강이 가장 멀리 번진다. (멀티샘플 끔과 4) 흐림의 몫이 0 이거나 끄면 그대로다.
// - 7. 피부를 뺀 장면과 툰, Lit 화소가 바이트까지 같다. (재질 그리기가 다른 재질의 상태를 건드리지 않는다) 미리 지은 뒤 첫 프레임은 프로그램을 짓지 않는다.
// - 8. 사본과 Lit 에서 만들기, HumanSkinRenderer 가 SkinMaterial 의 부위와 값을 읽는 것.
// - --image 를 주면 툰, Lit, 피부가 해와 점광과 그림자를 나눠 받는 장면을 640 x 360 으로 그려 남긴다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const System = globalThis;
const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
const imageIndex = process.argv.indexOf("--image");
const imagePath = imageIndex >= 0 ? path.resolve(process.argv[imageIndex + 1]) : null;

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>skinmaterial</title><body><canvas id=\"canvas\" width=\"640\" height=\"360\"></canvas></body>");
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
const consoleErrorList = [];
let result = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => consoleErrorList.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async (isImageDrawn) => {
		const vanilla = await import("/import.js");
		const { ToonRenderer, LitMaterial, SkinMaterial, UnlitMaterial, MeshBuilder, SkinnedModel, HumanSkinRenderer, RenderTarget, createBoxGeometry, createSphereGeometry, DrawQueue3D, PostProcessStack, ShadowMap, HdrImage, EnvironmentMap, Camera3D, Matrix4, Vector3 } = vanilla;
		const { SKIN_SHADING_SKIN, SKIN_SHADING_EYE, SKIN_SHADING_HAIR, SKIN_SHADING_OCCLUSION, SKIN_SHADING_FLUID, SKIN_SHADING_FACIALHAIR } = vanilla;
		const WIDTH = 160;
		const HEIGHT = 120;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		gl.getExtension("EXT_color_buffer_float");
		let linkCount = 0;
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			linkCount += 1;
			originalLinkProgram(program);
		};
		const target = new RenderTarget(gl, WIDTH, HEIGHT, true, { useFloatColor: true, depthBits: 24 });
		const renderer = new ToonRenderer(gl);
		renderer.setHdrOutput(true);
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 5, 0), Vector3.create(0, 0, 0), Vector3.create(0, 0, -1));
		const projectionMatrix = Matrix4.createOrthographic(-4, 4, -3, 3, 0.1, 20);
		const buildMesh = (geometry, matrix = Matrix4.createIdentity(), color = "#ffffff") => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, matrix, color, { hasOutline: false });
			return renderer.createMesh(builder.readArrays());
		};
		const readFloatPixels = (renderTarget) => {
			const width = renderTarget.getWidth();
			const height = renderTarget.getHeight();
			const pixels = new Float32Array(width * height * 4);
			renderTarget.resolve();
			gl.bindFramebuffer(gl.FRAMEBUFFER, renderTarget.getResolveFramebuffer());
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
			return pixels;
		};
		// 화소 (x, z) 의 색. (아래 줄부터 든 판이라 z 가 클수록 아래 줄)
		const readPixel = (pixels, x, z) => {
			const offset = (Math.floor((3 - z) / 0.05) * WIDTH + Math.floor((x + 4) / 0.05)) * 4;
			return Array.from(pixels.slice(offset, offset + 4));
		};
		const drawFrame = (callback, clearColor = [0, 0, 0, 1]) => {
			target.bind();
			gl.depthMask(true);
			gl.clearColor(...clearColor);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			callback();
			return readFloatPixels(target);
		};
		const drawDirect = (drawList, clearColor) => drawFrame(() => {
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			for (const [mesh, matrix, options] of drawList) {
				renderer.drawMesh(mesh, matrix, options);
			}
			renderer.endFrame();
		}, clearColor);
		const countDifferent = (first, second, isCounted = () => true) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				if (isCounted(index / 4) && (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2])) {
					count += 1;
				}
			}
			return count;
		};
		const floorMesh = buildMesh(createBoxGeometry(8, 0.1, 6), Matrix4.createTranslation(0, -0.05, 0));
		const casterMesh = buildMesh(createBoxGeometry(0.8, 0.4, 0.6), Matrix4.createTranslation(0, 1, 0));
		// 위를 보는 카드. (x 와 z 가 -1 ~ 1, u 는 x 를 따라 0 ~ 1, v 는 z 가 -1 인 변이 1 이라 그쪽이 가닥 끝이다)
		const cardMesh = buildMesh({ positions: new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), indices: [0, 3, 2, 0, 2, 1], uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]) });
		const identity = Matrix4.createIdentity();
		const output = { sunList: [], shadowList: [], ambientList: [] };

		// 1. 피부의 해.
		renderer.setPointLights([]);
		for (const isEnergyNormalized of [false, true]) {
			renderer.setLightModel({ isEnergyNormalized });
			for (const sunDirection of [[-0.5, -1, -0.3], [-0.03, -1, 0.02]]) {
				renderer.setLight(sunDirection, [1.2, 1.1, 0.9], [0, 0, 0], [0, 0, 0]);
				for (const roughness of [0.35, 0.6]) {
					const material = new SkinMaterial({ baseColorFactor: [0.7, 0.45, 0.35], roughnessRange: [roughness, 1], specularStrength: 1.5 });
					output.sunList.push({ isEnergyNormalized, sunDirection, roughness, color: readPixel(drawDirect([[floorMesh, identity, { material }]]), 0.02, 0.02) });
				}
			}
		}
		renderer.setLightModel({ isEnergyNormalized: false });

		// 2. 재질 셋이 받는 같은 그림자와 점광.
		const sunDirection = Vector3.create(-0.4, -1, -0.3);
		const shadowMap = new ShadowMap(gl, 1024);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), sunDirection, 5, 0.1, 20);
		renderer.setLight([sunDirection.x, sunDirection.y, sunDirection.z], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const skinFloor = new SkinMaterial({ baseColorFactor: [0.8, 0.8, 0.8] });
		const litFloor = new LitMaterial({ baseColorFactor: [0.8, 0.8, 0.8], roughnessFactor: 0.6 });
		const queue = new DrawQueue3D();
		const drawQueue = (fillQueue, clearColor) => {
			queue.clear();
			fillQueue();
			queue.drawShadows(renderer, shadowMap);
			return drawFrame(() => queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix), clearColor);
		};
		renderer.setShadow(shadowMap, 1);
		const shadowPixelList = [{ material: skinFloor }, { material: litFloor }, {}].map((options) => drawQueue(() => {
			queue.addMesh(floorMesh, identity, options);
			queue.addMesh(casterMesh, identity, { isBodyDrawn: false, castsShadow: true, material: undefined });
		}));
		const unshadowedPixelList = [{ material: skinFloor }, { material: litFloor }, {}].map((options) => drawQueue(() => queue.addMesh(floorMesh, identity, options)));
		// 받는 몫. (그림자 / 그림자 없음, 툰은 램프라 밝은 쪽과 그늘 쪽만 가른다)
		const shareList = shadowPixelList.map((pixels, index) => pixels.map((value, offset) => unshadowedPixelList[index][offset] > 0 ? value / unshadowedPixelList[index][offset] : 1));
		const shadowOutput = { litCount: 0, skinCount: 0, maximumShareDifference: 0, toonMismatchCount: 0 };
		for (let index = 0; index < WIDTH * HEIGHT; ++index) {
			const skinShare = shareList[0][index * 4];
			const litShare = shareList[1][index * 4];
			const toonShare = shareList[2][index * 4];
			shadowOutput.skinCount += skinShare < 0.01 ? 1 : 0;
			shadowOutput.litCount += litShare < 0.01 ? 1 : 0;
			shadowOutput.maximumShareDifference = Math.max(shadowOutput.maximumShareDifference, Math.abs(skinShare - litShare));
			shadowOutput.toonMismatchCount += (skinShare < 0.01 && toonShare > 0.99) || (skinShare > 0.99 && toonShare < 0.5) ? 1 : 0;
		}
		output.shadow = shadowOutput;
		renderer.setLight([0, -1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		renderer.setPointLights([{ position: [0, 0.6, 0], color: [1, 1, 1], intensity: 2, range: 1.5 }]);
		const pointPixelList = [skinFloor, litFloor].map((material) => drawDirect([[floorMesh, identity, { material }]]));
		output.pointList = [0.025, 0.525, 1.025, 1.325, 1.425, 2.025].map((x) => pointPixelList.map((pixels) => readPixel(pixels, x, 0.025)[0]));
		renderer.setPointLights([]);

		// 3. 고른 빛 아래의 흰 피부와 안개.
		const whiteSkin = new SkinMaterial({ baseColorFactor: [1, 1, 1] });
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		renderer.setLight([0, -1, 0], [0, 0, 0], [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
		output.ambientList.push(readPixel(drawDirect([[floorMesh, identity, { material: whiteSkin }]]), 0, 0));
		const environmentMap = EnvironmentMap.createFromHdrImage(gl, new HdrImage(8, 4, new Float32Array(8 * 4 * 4).fill(0.5)), { resolution: 32 });
		lightEnvironment.setEnvironmentMap(environmentMap);
		output.ambientList.push(readPixel(drawDirect([[floorMesh, identity, { material: whiteSkin }]]), 0, 0));
		output.litEnvironmentColor = readPixel(drawDirect([[floorMesh, identity, { material: new LitMaterial({ roughnessFactor: 0.6 }) }]]), 0, 0);
		lightEnvironment.setEnvironmentMap(null);
		lightEnvironment.setFog([0.2, 0.4, 0.6], 0.1, 1);
		const perspectiveMatrix = Matrix4.createPerspective(2 * Math.atan(3 / 5), 4 / 3, 0.1, 20);
		output.fogColor = readPixel(drawFrame(() => {
			renderer.beginFrameWithMatrices(viewMatrix, perspectiveMatrix);
			renderer.drawMesh(floorMesh, identity, { material: whiteSkin });
			renderer.endFrame();
		}), 0, 0);
		lightEnvironment.clearFog();

		// 4. 머리카락. (바탕 텍스처의 왼쪽 반은 알파 1, 오른쪽 반은 0.3)
		const createStripTexture = (texelList, options = {}) => renderer.createTexture({ width: texelList.length, height: 1, data: new Uint8Array(texelList.flat()) }, Object.assign({ isMipmapped: false, isColorData: true }, options));
		const hairTexture = createStripTexture(Array.from({ length: 32 }, (value, index) => [255, 255, 255, index < 16 ? 255 : 77]));
		const hairMaterial = new SkinMaterial({ shading: SKIN_SHADING_HAIR, baseColorFactor: [0.6, 0.4, 0.2], baseColorTexture: hairTexture });
		renderer.setLight([sunDirection.x, sunDirection.y, sunDirection.z], [1, 1, 1], [0.3, 0.3, 0.3], [0.3, 0.3, 0.3]);
		const hairMatrix = Matrix4.createTranslation(0, 1, 0);
		const drawHair = (isFringe) => drawQueue(() => {
			queue.addMesh(floorMesh, identity, { material: litFloor });
			queue.addMesh(cardMesh, hairMatrix, { material: hairMaterial });
			if (isFringe) {
				queue.addMesh(cardMesh, hairMatrix, { material: hairMaterial.getFringeMaterial(), castsShadow: false });
			}
		});
		const floorOnlyPixels = drawQueue(() => queue.addMesh(floorMesh, identity, { material: litFloor }));
		const cutoutPixels = drawHair(false);
		const fringePixels = drawHair(true);
		// 그림자는 해를 따라 (-0.4, -0.3) 만큼 옮겨진 바닥이다. (카드가 가리지 않는 z -1.2 의 띠를 본다, 짙은 반의 그림자는 x -1.4 ~ -0.4, 옅은 반은 -0.4 ~ 0.6)
		const readCardSides = (pixels) => [-0.5, 0.5].map((x) => readPixel(pixels, x, 0)[0]);
		const readShadowSides = (pixels) => [-0.9, 0.1].map((x) => readPixel(pixels, x, -1.2)[0]);
		hairMaterial.setHairSway(0.4, 1);
		renderer.setFrameTime(0.4);
		const swayPixels = drawHair(false);
		renderer.setFrameTime(1.6);
		const laterSwayPixels = drawHair(false);
		hairMaterial.setHairSway(0, 1);
		output.hair = {
			floorSides: readCardSides(floorOnlyPixels),
			cutoutSides: readCardSides(cutoutPixels),
			fringeSides: readCardSides(fringePixels),
			floorShadowSides: readShadowSides(floorOnlyPixels),
			shadowSides: readShadowSides(cutoutPixels),
			fringeShadowSides: readShadowSides(fringePixels),
			swayDifferentCount: countDifferent(swayPixels, cutoutPixels),
			swayTimeDifferentCount: countDifferent(swayPixels, laterSwayPixels),
			swayShadowDifferentCount: countDifferent(swayPixels, laterSwayPixels, (index) => Math.floor(index / WIDTH) >= 84 && Math.floor(index / WIDTH) < 86),
			stillDifferentCount: countDifferent(drawHair(false), cutoutPixels),
			cullMode: hairMaterial.getCullMode(),
			alphaCutoff: hairMaterial.readMeshAlphaCutoff(),
			hasNoFringe: new SkinMaterial({}).getFringeMaterial() === null,
			isFringeShared: hairMaterial.getFringeMaterial() === hairMaterial.getFringeMaterial(),
		};

		// 5. 눈, 차폐, 유체. (판의 UV 가운데가 동공이다)
		const eyeMaterial = new SkinMaterial({ shading: SKIN_SHADING_EYE, baseColorFactor: [0.9, 0.9, 0.9] });
		eyeMaterial.setIrisTextures(createStripTexture([[40, 90, 160, 255], [40, 90, 160, 255]]), null);
		eyeMaterial.setEyeParameters(0.2, 0.08, 0);
		renderer.setShadow(null);
		const eyePixels = drawDirect([[cardMesh, identity, { material: eyeMaterial }]]);
		output.eye = { pupil: readPixel(eyePixels, 0, 0), iris: readPixel(eyePixels, 0.3, 0), sclera: readPixel(eyePixels, 0.85, 0) };
		const occlusionMaterial = new SkinMaterial({ shading: SKIN_SHADING_OCCLUSION, baseColorFactor: [0.4, 1, 1] });
		const fluidMaterial = new SkinMaterial({ shading: SKIN_SHADING_FLUID, baseColorFactor: [0.8, 1, 1] });
		const basePixels = drawDirect([[floorMesh, identity, { material: litFloor }]]);
		const drawOverlay = (material) => drawQueue(() => {
			queue.addMesh(floorMesh, identity, { material: litFloor });
			queue.addMesh(cardMesh, Matrix4.createTranslation(0, 0.2, 0), { material });
		});
		output.overlay = { base: readPixel(basePixels, 0, 0), occlusion: readPixel(drawOverlay(occlusionMaterial), 0, 0), fluid: readPixel(drawOverlay(fluidMaterial), 0, 0), castsShadow: occlusionMaterial.getCastsShadow() || fluidMaterial.getCastsShadow() };

		// 6. 표면 아래 흐림. (옆에서 해를 받는 피부 공 앞에 툰 막대, 옆에 Lit 공, 흐림의 폭은 공 반지름의 십분의 일쯤)
		const sphereMesh = buildMesh(createSphereGeometry(1, 64, 48));
		const barMesh = buildMesh(createBoxGeometry(0.2, 3, 0.2), Matrix4.createTranslation(-0.45, 0, 1.4), "#60a0d0");
		const camera = new Camera3D();
		camera.setPerspective(0.7, 0.1, 30);
		camera.setAspectRatio(WIDTH / HEIGHT);
		camera.lookAt(Vector3.create(0.6, 0, 6), Vector3.create(0.6, 0, 0), Vector3.create(0, 1, 0));
		renderer.setLight([-1, 0, -0.1], [2, 2, 2], [0.02, 0.02, 0.02], [0.02, 0.02, 0.02]);
		const scatteredSkin = new SkinMaterial({ baseColorFactor: [0.8, 0.8, 0.8], roughnessRange: [0.5, 0.7], sheenStrength: 0 });
		const litBall = new LitMaterial({ baseColorFactor: [0.5, 0.6, 0.5], roughnessFactor: 0.5 });
		output.scatterList = [];
		const readMask = (postProcess, isSkinDrawn) => {
			// 피부가 보이는 화소. (빛을 내는 재질로 바꿔 그린 판에서 읽는다)
			queue.clear();
			queue.addMesh(sphereMesh, identity, { material: new UnlitMaterial({ baseColorFactor: isSkinDrawn ? [50, 0, 0] : [0, 0, 0] }) });
			queue.addMesh(barMesh, identity, {});
			queue.addMesh(sphereMesh, Matrix4.createTranslation(2.2, 0, 0), { material: litBall });
			postProcess.begin([0, 0, 0]);
			queue.draw(renderer, camera);
			return readFloatPixels(postProcess.getSceneRenderTarget());
		};
		for (const sampleCount of [0, 4]) {
			const postProcess = new PostProcessStack(gl, WIDTH, HEIGHT, { depthBits: 24, sampleCount });
			queue.setPostProcess(postProcess);
			const drawScattered = (options, isSkinDrawn = true) => {
				postProcess.setSubsurfaceScattering(options);
				queue.clear();
				if (isSkinDrawn) {
					queue.addMesh(sphereMesh, identity, { material: scatteredSkin });
				}
				queue.addMesh(barMesh, identity, {});
				queue.addMesh(sphereMesh, Matrix4.createTranslation(2.2, 0, 0), { material: litBall });
				postProcess.begin([0.1, 0.1, 0.1]);
				queue.draw(renderer, camera);
				const drawCallCount = renderer.getFrameStatistics().drawCallCount;
				return { pixels: readFloatPixels(postProcess.getSceneRenderTarget()), drawCallCount };
			};
			const mask = readMask(postProcess, true);
			const offFrame = drawScattered(null);
			const onFrame = drawScattered({ isEnabled: true, scatterWidth: 0.3 });
			const offAgainFrame = drawScattered(null);
			scatteredSkin.setSubsurfaceAmount(0);
			const zeroAmountFrame = drawScattered({ isEnabled: true, scatterWidth: 0.3 });
			scatteredSkin.setSubsurfaceAmount(1);
			const withoutSkinFrame = drawScattered(null, false);
			const isSkinPixel = (index) => mask[index * 4] > 0.5;
			const offSum = [0, 0, 0];
			const onSum = [0, 0, 0];
			for (let index = 0; index < WIDTH * HEIGHT; ++index) {
				for (let channel = 0; channel < 3; ++channel) {
					offSum[channel] += offFrame.pixels[index * 4 + channel];
					onSum[channel] += onFrame.pixels[index * 4 + channel];
				}
			}
			// 가운데 줄에서 그늘 쪽으로 번진 빛. (공의 해 쪽은 오른쪽이다, 경계 왼쪽 화소의 합)
			const row = HEIGHT / 2;
			const spread = [0, 0, 0];
			let shadedCount = 0;
			for (let column = 0; column < WIDTH; ++column) {
				const index = row * WIDTH + column;
				if (isSkinPixel(index) && offFrame.pixels[index * 4] < 0.05) {
					shadedCount += 1;
					for (let channel = 0; channel < 3; ++channel) {
						spread[channel] += onFrame.pixels[index * 4 + channel] - offFrame.pixels[index * 4 + channel];
					}
				}
			}
			output.scatterList.push({
				sampleCount: postProcess.getSceneRenderTarget().getSampleCount(),
				skinDifferentCount: countDifferent(offFrame.pixels, onFrame.pixels, isSkinPixel),
				otherDifferentCount: countDifferent(offFrame.pixels, onFrame.pixels, (index) => !isSkinPixel(index)),
				offAgainDifferentCount: countDifferent(offFrame.pixels, offAgainFrame.pixels),
				zeroAmountDifferentCount: countDifferent(offFrame.pixels, zeroAmountFrame.pixels),
				withoutSkinDifferentCount: countDifferent(offFrame.pixels, withoutSkinFrame.pixels, (index) => !isSkinPixel(index)),
				drawCallCounts: [offFrame.drawCallCount, onFrame.drawCallCount, zeroAmountFrame.drawCallCount],
				offSum, onSum, spread, shadedCount,
				isEnabled: postProcess.isSubsurfaceScatteringEnabled(),
			});
			postProcess.destroy();
			queue.setPostProcess(null);
		}
		const ldrPostProcess = new PostProcessStack(gl, 16, 16, { useFloatColor: false });
		ldrPostProcess.setSubsurfaceScattering({ isEnabled: true });
		output.isLdrEnabled = ldrPostProcess.isSubsurfaceScatteringEnabled();
		ldrPostProcess.destroy();

		// 7. 미리 짓기. (새 렌더러에 부위 여섯과 점광과 그림자와 표면 아래 흐림, 첫 프레임의 linkProgram 수)
		{
			const prewarmRenderer = new ToonRenderer(gl);
			prewarmRenderer.setHdrOutput(true);
			prewarmRenderer.setShadow(shadowMap, 0.8);
			prewarmRenderer.setPointLights([{ position: [0, 1, 0], range: 4 }]);
			const postProcess = new PostProcessStack(gl, WIDTH, HEIGHT, { depthBits: 24 });
			postProcess.setSubsurfaceScattering({ isEnabled: true });
			const prewarmQueue = new DrawQueue3D();
			prewarmQueue.setPostProcess(postProcess);
			const builder = new MeshBuilder();
			builder.addPart(createSphereGeometry(0.5, 16, 12), Matrix4.createIdentity(), "#ffffff", {});
			const mesh = prewarmRenderer.createMesh(builder.readArrays());
			const hair = new SkinMaterial({ shading: SKIN_SHADING_HAIR, hairSwayAmplitude: 0.1 });
			const materialList = [new SkinMaterial({}), new SkinMaterial({ shading: SKIN_SHADING_EYE }), hair, hair.getFringeMaterial(), new SkinMaterial({ shading: SKIN_SHADING_FACIALHAIR }), new SkinMaterial({ shading: SKIN_SHADING_OCCLUSION }), new SkinMaterial({ shading: SKIN_SHADING_FLUID })];
			materialList.forEach((material, index) => prewarmQueue.addMesh(mesh, Matrix4.createTranslation(index - 3, 0, 0), { material }));
			await prewarmRenderer.prewarmDrawQueue(prewarmQueue).wait();
			await postProcess.prewarm().wait();
			const linkStart = linkCount;
			prewarmQueue.drawShadows(prewarmRenderer, shadowMap);
			postProcess.begin([0, 0, 0]);
			prewarmQueue.draw(prewarmRenderer, camera);
			postProcess.end(null, [0, 0, WIDTH, HEIGHT]);
			output.prewarmLinkCount = linkCount - linkStart;
			prewarmRenderer.destroy();
			postProcess.destroy();
		}

		// 8. 사본, Lit 에서 만들기, 스킨 모형 꼴.
		const source = new SkinMaterial({ name: "source", shading: SKIN_SHADING_EYE, baseColorFactor: [0.2, 0.3, 0.4] });
		source.setEyeParameters(0.3, 0.1, 0.02);
		const instance = source.createInstance();
		instance.setEyeParameters(0.4, 0.1, 0.02);
		const fromLit = SkinMaterial.createFromLitMaterial(new LitMaterial({ baseColorFactor: [0.1, 0.2, 0.3], roughnessFactor: 0.7 }), SKIN_SHADING_FACIALHAIR);
		output.copy = {
			isSkin: instance instanceof SkinMaterial && instance instanceof LitMaterial,
			shading: instance.getShading(),
			irisRadii: [source.getEyeParameters().irisRadius, instance.getEyeParameters().irisRadius],
			fromLitColor: fromLit.getBaseColorFactor(),
			fromLitRoughness: fromLit.getRoughnessFactor(),
			fromLitShading: fromLit.getShading(),
			shaderName: fromLit.getShader().getName(),
			keywordList: fromLit.readKeywordList(),
			resetState: (() => {
				fromLit.setShading(SKIN_SHADING_OCCLUSION);
				fromLit.setShading(SKIN_SHADING_SKIN);
				return [fromLit.getBlendMode(), fromLit.getCastsShadow(), fromLit.getReceivesFog(), fromLit.getCullMode(), fromLit.readKeywordList().join(",")];
			})(),
		};
		const skinRenderer = new HumanSkinRenderer(gl);
		const foxModel = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", skinRenderer);
		foxModel.update(0);
		// 추가 텍스처는 setTexture 로 준다. (높이 무늬와 마이크로 노멀, createFromLitMaterial 이 그대로 받는다)
		const foxMaterial = foxModel.getMaterial(0).createInstance();
		foxMaterial.setTexture("detailHeightTexture", vanilla.SKIN_TEXTURE_UNIT_DETAILHEIGHT, createStripTexture([[90, 90, 90, 255], [160, 160, 160, 255], [120, 120, 120, 255], [200, 200, 200, 255]], { isColorData: false }));
		foxMaterial.setTexture("microTexture", vanilla.SKIN_TEXTURE_UNIT_MICRO, createStripTexture([[128, 128, 255, 255], [160, 110, 240, 200]], { isColorData: false }));
		const mrtTarget = new RenderTarget(gl, WIDTH, HEIGHT, true, { colorAttachmentCount: 4, useFloatColor: true, useDepthTexture: true });
		const foxCamera = new Camera3D();
		foxCamera.setPerspective(0.9, 1, 2000);
		foxCamera.setAspectRatio(WIDTH / HEIGHT);
		foxCamera.lookAt(Vector3.create(60, 80, 160), Vector3.create(0, 40, 0), Vector3.create(0, 1, 0));
		const drawFox = (material) => {
			foxModel.setMaterial(0, material);
			mrtTarget.bind();
			gl.enable(gl.DEPTH_TEST);
			gl.depthMask(true);
			gl.disable(gl.BLEND);
			gl.disable(gl.CULL_FACE);
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			skinRenderer.draw(foxModel, foxCamera.getViewProjectionMatrix().getElements(), identity.getElements(), 60, 80, 160);
			gl.bindFramebuffer(gl.FRAMEBUFFER, mrtTarget.getResolveFramebuffer());
			const pixelList = [0, 1, 2, 3].map((attachmentIndex) => {
				const pixels = new Float32Array(WIDTH * HEIGHT * 4);
				gl.readBuffer(gl.COLOR_ATTACHMENT0 + attachmentIndex);
				gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.FLOAT, pixels);
				return pixels;
			});
			gl.readBuffer(gl.COLOR_ATTACHMENT0);
			return pixelList;
		};
		const countFoxDifferent = (first, second) => first.reduce((count, pixels, index) => count + countDifferent(pixels, second[index]), 0);
		skinRenderer.setSpecularStrength(1.7);
		skinRenderer.setRoughnessRange(0.4, 0.8);
		const litFoxPixels = drawFox(foxMaterial);
		skinRenderer.setSpecularStrength(1);
		skinRenderer.setRoughnessRange(0.32, 0.62);
		const defaultFoxPixels = drawFox(foxMaterial);
		const skinFox = SkinMaterial.createFromLitMaterial(foxMaterial);
		skinFox.setSpecularStrength(1.7);
		skinFox.setRoughnessRange(0.4, 0.8);
		const skinFoxPixels = drawFox(skinFox);
		const hairFox = SkinMaterial.createFromLitMaterial(foxMaterial, SKIN_SHADING_FACIALHAIR);
		output.human = {
			drawnCount: litFoxPixels[1].filter((value, index) => index % 4 === 3 && value > 0).length,
			valueDifferentCount: countFoxDifferent(litFoxPixels, defaultFoxPixels),
			sameValueDifferentCount: countFoxDifferent(litFoxPixels, skinFoxPixels),
			hairShading: skinRenderer.getMaterialShadingMode(hairFox),
			hairDifferentCount: countFoxDifferent(skinFoxPixels, drawFox(hairFox)),
			litShading: skinRenderer.getMaterialShadingMode(foxMaterial),
		};
		output.errorList = [];
		for (let error = gl.getError(); error !== 0; error = gl.getError()) {
			output.errorList.push(error);
		}

		// 그림. (툰 상자와 공, Lit 금속 공과 바닥, 피부 공 둘, 해와 파란 점광, 막대의 그림자가 셋을 가로지른다)
		if (isImageDrawn) {
			const canvas = document.getElementById("canvas");
			const sceneRenderer = new ToonRenderer(gl);
			sceneRenderer.setHdrOutput(true);
			const build = (geometry, color, hasOutline) => {
				const builder = new MeshBuilder();
				builder.addPart(geometry, Matrix4.createIdentity(), color, { hasOutline });
				return sceneRenderer.createMesh(builder.readArrays());
			};
			const ball = build(createSphereGeometry(0.5, 64, 48), "#ffffff", false);
			const toonBall = build(createSphereGeometry(0.5, 64, 48), "#e08850", true);
			const floor = build(createBoxGeometry(8, 0.1, 6), "#ffffff", false);
			const bar = build(createBoxGeometry(6, 0.12, 0.12), "#5080d0", true);
			const light = [-0.35, -0.8, -0.75];
			const sceneShadowMap = new ShadowMap(gl, 2048);
			sceneShadowMap.updateLightMatrix(Vector3.create(0, 0.5, 0), Vector3.create(...light), 4, 0.1, 20);
			sceneRenderer.setShadow(sceneShadowMap, 0.95);
			sceneRenderer.setLight(light, [1.3, 1.2, 1.05], [0.28, 0.31, 0.38], [0.14, 0.12, 0.1]);
			sceneRenderer.setPointLights([{ position: [-2.2, 0.5, 1.2], color: [0.2, 0.45, 1], intensity: 2.5, range: 3.5 }]);
			const postProcess = new PostProcessStack(gl, canvas.width, canvas.height, { depthBits: 24, sampleCount: 4 });
			postProcess.setSubsurfaceScattering({ isEnabled: true, scatterWidth: 0.12 });
			const sceneQueue = new DrawQueue3D();
			sceneQueue.setPostProcess(postProcess);
			sceneQueue.addMesh(floor, Matrix4.createTranslation(0, -0.05, 0), { material: new LitMaterial({ baseColorFactor: [0.45, 0.46, 0.5], roughnessFactor: 0.8 }) });
			sceneQueue.addMesh(toonBall, Matrix4.createTranslation(-1.8, 0.5, 0));
			sceneQueue.addMesh(ball, Matrix4.createTranslation(-0.6, 0.5, 0), { material: new SkinMaterial({ baseColorFactor: [0.72, 0.46, 0.36], roughnessRange: [0.4, 0.6] }) });
			sceneQueue.addMesh(ball, Matrix4.createTranslation(0.6, 0.5, 0), { material: new LitMaterial({ baseColorFactor: [0.72, 0.46, 0.36], roughnessFactor: 0.5 }) });
			sceneQueue.addMesh(ball, Matrix4.createTranslation(1.8, 0.5, 0), { material: new LitMaterial({ baseColorFactor: [0.9, 0.7, 0.4], metallicFactor: 1, roughnessFactor: 0.3 }) });
			sceneQueue.addMesh(bar, Matrix4.createTranslation(0, 1.35, 1.05));
			const sceneCamera = new Camera3D();
			sceneCamera.setPerspective(0.62, 0.1, 40);
			sceneCamera.setAspectRatio(canvas.width / canvas.height);
			sceneCamera.lookAt(Vector3.create(0, 1.9, 6), Vector3.create(0, 0.45, 0), Vector3.create(0, 1, 0));
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, canvas.width, canvas.height);
			sceneQueue.drawShadows(sceneRenderer, sceneShadowMap);
			postProcess.begin([0.06, 0.065, 0.08]);
			sceneQueue.draw(sceneRenderer, sceneCamera);
			postProcess.end(null, [0, 0, canvas.width, canvas.height]);
			output.image = canvas.toDataURL("image/png");
		}
		const metalMaterial = new LitMaterial({ metallicFactor: 1 });
		output.bakedMetallicList = [metalMaterial, SkinMaterial.createFromLitMaterial(metalMaterial)].map((material) => material.readLightBakeMaterial().metallic);
		return output;
	}, imagePath !== null);
}
finally {
	await browser.close();
	server.close();
}
if (imagePath !== null) {
	fs.writeFileSync(imagePath, System.Buffer.from(result.image.slice(result.image.indexOf(",") + 1), "base64"));
	console.log("그림: " + imagePath);
}
checkEqual(consoleErrorList.length, 0, "페이지 오류 없음: " + consoleErrorList.slice(0, 3).join(" | "));
checkEqual(result.errorList.length, 0, "GL 오류 없음 " + result.errorList.join(","));

//==============================================================================
// 피부의 해를 CPU 로 셈하기. (노멀과 시선이 (0, 1, 0), 두 로브 GGX, 확산은 바탕색 x 색 x N.L)
//==============================================================================
function computeSkinSun(sunDirection, roughnessMinimum, isEnergyNormalized) {
	const length = Math.hypot(...sunDirection);
	const lightDirection = sunDirection.map((value) => -value / length);
	const normalDotLight = lightDirection[1];
	const halfLength = Math.hypot(lightDirection[0], lightDirection[1] + 1, lightDirection[2]);
	const normalDotHalf = (lightDirection[1] + 1) / halfLength;
	const roughness = Math.max(0.28, Math.min(1, roughnessMinimum * 0.9));
	const fresnelBase = 0.028 * 1.5 * 1.2;
	const fresnel = fresnelBase + (1 - fresnelBase) * Math.pow(1 - normalDotHalf, 5);
	const readLobe = (lobeRoughness) => {
		const alpha = lobeRoughness * lobeRoughness;
		const alphaSquared = alpha * alpha;
		const denominator = normalDotHalf * normalDotHalf * (alphaSquared - 1) + 1;
		const geometryK = alpha * 0.5;
		return alphaSquared / (Math.PI * denominator * denominator) * (normalDotLight / (normalDotLight * (1 - geometryK) + geometryK)) / (4 * normalDotLight);
	};
	const specular = fresnel * (0.8 * readLobe(roughness) + 0.2 * readLobe(Math.max(0.2, roughness * 0.65))) * Math.PI * normalDotLight;
	const scale = isEnergyNormalized ? 1 / Math.PI : 1;
	return [0.7, 0.45, 0.35].map((baseColor, channel) => (baseColor * normalDotLight + specular) * [1.2, 1.1, 0.9][channel] * scale);
}
let worstSunDifference = 0;
for (const { isEnergyNormalized, sunDirection, roughness, color } of result.sunList) {
	const expected = computeSkinSun(sunDirection, roughness, isEnergyNormalized);
	for (let channel = 0; channel < 3; ++channel) {
		worstSunDifference = Math.max(worstSunDifference, Math.abs(color[channel] - expected[channel]) / expected[channel]);
	}
	check(expected.every((value, channel) => Math.abs(color[channel] - value) / value < 0.015), "피부의 해가 식과 같다: " + JSON.stringify({ isEnergyNormalized, sunDirection, roughness, color, expected }));
}

// 2. 같은 그림자와 점광.
check(result.shadow.skinCount > 100, "피부 바닥에 그림자가 진다 (" + result.shadow.skinCount + ")");
check(result.shadow.maximumShareDifference < 0.01, "피부와 Lit 이 받는 그림자의 몫이 같다 (" + result.shadow.maximumShareDifference + ")");
checkEqual(result.shadow.skinCount, result.shadow.litCount, "다 가린 화소 수가 피부와 Lit 이 같다");
checkEqual(result.shadow.toonMismatchCount, 0, "툰의 그늘도 같은 자리다");
const pointFalloff = (x) => {
	const distance = Math.hypot(x, 0.6);
	return Math.pow(Math.max(0, 1 - Math.pow(distance / 1.5, 4)), 2);
};
result.pointList.forEach(([skinValue, litValue], index) => {
	const x = [0.025, 0.525, 1.025, 1.325, 1.425, 2.025][index];
	checkEqual(skinValue > 0, litValue > 0, "점광이 닿는 끝이 같다 (x " + x + ", 피부 " + skinValue + ", Lit " + litValue + ")");
	check(x > 1.38 ? skinValue === 0 : skinValue > 0, "range 안에만 닿는다 (x " + x + ", " + skinValue + ", 감쇠 " + pointFalloff(x) + ")");
});

// 3. 고른 빛.
check(result.ambientList[0].slice(0, 3).every((value) => Math.abs(value - 0.5) < 0.002), "고른 반구 아래 흰 피부가 그 빛과 같은 밝기다 " + JSON.stringify(result.ambientList[0]));
check(result.ambientList[1].slice(0, 3).every((value, channel) => value > 0.45 && Math.abs(value - result.litEnvironmentColor[channel]) < 0.002), "고른 환경맵 아래 흰 피부가 흰 Lit 과 같은 밝기다 " + JSON.stringify([result.ambientList[1], result.litEnvironmentColor]));
check([0.2, 0.4, 0.6].every((value, channel) => Math.abs(result.fogColor[channel] - value) < 0.002), "안개 끝 거리를 넘으면 안개 색 " + JSON.stringify(result.fogColor));

// 4. 머리카락. (왼쪽 반이 알파 1, 오른쪽 반이 0.3)
const hair = result.hair;
check(Math.abs(hair.cutoutSides[0] - hair.floorSides[0]) > 0.02, "컷아웃은 알파 1 인 반을 그린다 " + JSON.stringify(hair));
checkEqual(hair.cutoutSides[1], hair.floorSides[1], "컷아웃은 알파 0.3 인 반을 버린다");
check(Math.abs(hair.fringeSides[0] - hair.cutoutSides[0]) < 0.001, "옅은 가장자리 패스는 짙은 반을 다시 그리지 않는다");
check(Math.abs(hair.fringeSides[1] - hair.floorSides[1]) > 0.02, "옅은 가장자리 패스가 알파 0.3 인 반을 섞는다");
check(hair.shadowSides[0] < hair.floorShadowSides[0] * 0.9 && Math.abs(hair.shadowSides[1] - hair.floorShadowSides[1]) < 0.001, "그림자도 잘린다 " + JSON.stringify([hair.floorShadowSides, hair.shadowSides]));
check(hair.fringeShadowSides.every((value, side) => value === hair.shadowSides[side]), "옅은 가장자리는 그림자를 드리우지 않는다");
check(hair.swayDifferentCount > 20 && hair.swayTimeDifferentCount > 20, "흔들림이 몸을 옮긴다 (" + hair.swayDifferentCount + ", 시각 " + hair.swayTimeDifferentCount + ")");
check(hair.swayShadowDifferentCount > 0, "그림자도 흔들린다 (" + hair.swayShadowDifferentCount + ")");
checkEqual(hair.stillDifferentCount, 0, "진폭 0 이면 흔들림을 켜기 앞과 바이트까지 같다");
checkEqual(hair.cullMode, "off", "머리카락은 양면");
checkEqual(hair.alphaCutoff, 0.5, "머리카락의 처음 문턱");
check(hair.hasNoFringe && hair.isFringeShared, "옅은 가장자리 재질은 머리카락만, 하나를 다시 쓴다");

// 5. 눈, 차폐, 유체.
check(result.eye.pupil[1] < result.eye.iris[1] && result.eye.iris[0] < result.eye.sclera[0] * 0.7, "동공, 홍채, 공막의 차례로 밝다 " + JSON.stringify(result.eye));
check(result.overlay.occlusion.slice(0, 3).every((value, channel) => Math.abs(value - result.overlay.base[channel] * 0.6) < 0.01), "차폐가 바탕을 짙기 0.4 만큼 어둡게 한다 " + JSON.stringify(result.overlay));
check(result.overlay.fluid.slice(0, 3).every((value, channel) => value >= result.overlay.base[channel]) && result.overlay.fluid[0] > result.overlay.base[0], "유체는 더하기만 한다 " + JSON.stringify(result.overlay));
checkEqual(result.overlay.castsShadow, false, "차폐와 유체는 그림자를 드리우지 않는다");

// 6. 표면 아래 흐림.
for (const scatter of result.scatterList) {
	const name = "멀티샘플 " + scatter.sampleCount + ": ";
	check(scatter.skinDifferentCount > 500, name + "피부가 흐려진다 (" + scatter.skinDifferentCount + ")");
	checkEqual(scatter.otherDifferentCount, 0, name + "피부가 아닌 화소는 그대로");
	checkEqual(scatter.offAgainDifferentCount, 0, name + "끄면 처음 화면 그대로");
	checkEqual(scatter.zeroAmountDifferentCount, 0, name + "흐림의 몫이 0 이면 그대로");
	checkEqual(scatter.withoutSkinDifferentCount, 0, name + "피부를 뺀 장면과 툰, Lit 화소가 같다");
	checkEqual(scatter.drawCallCounts.join(","), [scatter.drawCallCounts[0], scatter.drawCallCounts[0] + 1, scatter.drawCallCounts[0]].join(","), name + "켠 프레임에만 피부를 한 번 더 그린다");
	check(scatter.onSum.every((value, channel) => Math.abs(value - scatter.offSum[channel]) / scatter.offSum[channel] < 0.02), name + "빛의 합이 그대로다 " + JSON.stringify([scatter.offSum, scatter.onSum]));
	check(scatter.shadedCount > 5 && scatter.spread[0] > scatter.spread[1] && scatter.spread[1] > scatter.spread[2] && scatter.spread[2] > 0, name + "그늘 쪽으로 빨강이 가장 멀리 번진다 " + JSON.stringify(scatter.spread));
}
check(result.scatterList[0].sampleCount === 0 && result.scatterList[1].sampleCount > 1, "멀티샘플을 끈 판과 켠 판을 다 보았다");
checkEqual(result.isLdrEnabled, false, "실수 색이 아닌 씬 판에서는 그리지 않는다");
checkEqual(result.prewarmLinkCount, 0, "미리 지은 뒤 첫 프레임은 프로그램을 짓지 않는다");

// 8. 사본과 스킨 모형 꼴.
check(result.copy.isSkin, "사본은 SkinMaterial 이다");
checkEqual(result.copy.shading, 1, "사본의 부위");
checkEqual(result.copy.irisRadii.join(","), "0.3,0.4", "사본의 값은 갈라진다");
checkEqual(result.copy.fromLitColor.join(","), "0.1,0.2,0.3", "Lit 의 바탕색을 받는다");
checkEqual(result.copy.fromLitRoughness, 0.7, "Lit 의 러프니스를 받는다");
checkEqual(result.copy.fromLitShading, 5, "Lit 에서 만들 때 준 부위");
checkEqual(result.copy.shaderName, "vanilla/skinMesh", "메시 꼴 셰이더");
checkEqual(result.copy.keywordList.join(","), "skinFacialHair", "부위의 키워드");
checkEqual(result.copy.resetState.join("/"), "/true/true/back/", "부위를 피부로 되돌리면 재질 상태도 피부의 처음 값");
check(result.human.drawnCount > 500, "HumanSkinRenderer 가 여우를 그린다 (" + result.human.drawnCount + ")");
check(result.human.valueDifferentCount > 500, "렌더러의 값이 화면을 바꾼다 (" + result.human.valueDifferentCount + ")");
checkEqual(result.human.sameValueDifferentCount, 0, "SkinMaterial 의 값으로 그린 것과 렌더러에 같은 값을 준 것이 판 넷 모두 바이트까지 같다");
checkEqual(result.human.hairShading, 5, "등록하지 않은 SkinMaterial 은 그 재질의 부위로 그린다");
checkEqual(result.human.litShading, 0, "등록하지 않은 그 밖의 머티리얼은 피부다");
check(result.human.hairDifferentCount > 500, "부위가 다르면 화면이 다르다 (" + result.human.hairDifferentCount + ")");
// 금속 값이 있는 재질을 피부로 바꾸면 굽기와 화면 공간 반사는 금속이 아닌 것으로 읽는다.
checkEqual(result.bakedMetallicList.join(), "1,0", "피부의 금속 값");
console.log("탐침 해 " + worstSunDifference.toFixed(5) + ", 그림자 " + JSON.stringify(result.shadow) + ", 고른 빛 " + result.ambientList.map((color) => color[0].toFixed(4)).join("/") + ", 흐림 " + result.scatterList.map((scatter) => scatter.skinDifferentCount + " 화소, 합 " + (scatter.onSum[0] / scatter.offSum[0]).toFixed(4) + ", 번짐 " + scatter.spread.map((value) => value.toFixed(3)).join("/")).join(" | "));
finish("skinmaterialchrome");

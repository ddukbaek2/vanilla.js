//==============================================================================
// Lit 과 Unlit 재질의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/litmaterialchrome.test.mjs)
// - 160 x 120 의 RGBA16F 판에 HDR 출력(선형 값 그대로)으로 그리고, 화소를 CPU 로 셈한 PBR 식(GGX 분포, Smith 가림, Schlick 프레넬)과 견준다.
//   카메라는 위에서 곧게 내려다보는 직교라 시선이 (0, 1, 0) 으로 같고, 화소 하나가 월드 0.05 다. (화소 (x, y) 는 월드 ((x + 0.5) x 0.05 - 4, 0, 3 - (y + 0.5) x 0.05))
// - 1. 금속 다섯 x 거칠기 넷의 판 격자: 해 방향 둘(비스듬한 것, 거의 곧은 것), 빛 꼴 둘(그대로, ÷π). 상대 차이 1.5% 안.
// - 2. 점광의 거리 감쇠(range, decay, rangeExponent 네 벌)와 스포트라이트의 원뿔(inner 0.3, outer 0.6): 바닥 한 줄의 화소 일곱. range 밖과 원뿔 밖은 0.
// - 3. 점광과 스포트라이트의 그림자: 상자 그림자 가운데는 빛이 없고, 그림자 밖은 상자 없이 그린 것과 같다.
// - 4. 텍스처(바탕색, 금속 거칠기, 가림, 빛남), 불투명도 0.5 섞기, 알파 시험.
// - 5. 섞인 장면(DrawQueue3D, 해 그림자): 툰 상자가 Lit 바닥에, Lit 상자가 툰 바닥에, Unlit 상자가 Lit 바닥에 그림자를 드리운다. castsShadow 를 끈 상자는 드리우지 않는다. Unlit 의 화소는 정한 색 그대로다.
//   Lit 과 Unlit 의 몸을 빼고 그린 장면과 툰 화소가 바이트까지 같다. (재질 그리기가 툰의 GL 상태를 건드리지 않는다)
// - 6. 인스턴싱: 하나씩 그린 것과 DrawQueue3D 의 addMesh(자동 묶음), addMeshInstanced, addMeshInstanceBuffer 가 바이트까지 같다.
// - 7. 옛 Material: LitMaterial 과 같은 클래스이고 new Material(gl, program), setTexture, setBaseColorFactor, createInstance, destroy 가 그대로 돈다. 스킨 모형(fox.glb)에 값으로 지은 LitMaterial 을 걸어도 그려진다.
// - 8. 스킨 모형의 장면 빛: SkinnedModelRenderer 의 LightEnvironment 에 점광을 두면 밝아지고, 아틀라스를 받으면 벽 뒤의 여우에는 그 빛이 닿지 않으며, 점광을 빼면 처음 화면으로 돌아온다.
// - 9. 거리 안개: 원근 카메라(y = 0 의 화소 자리가 직교와 같은 시야각)에서 끝 거리를 넘은 Lit 과 Unlit 은 안개 색이고, 반쯤 든 Unlit 은 반씩 섞인다. 안개 받음을 끈 재질과 툰은 그대로다.
// - 10. 줄바꿈 없이 주석으로 끝나는 셰이더 조각: 툰, Lit, Unlit 이 모두 지어지고, 아무 일도 하지 않는 조각이라 조각 없이 그린 것과 바이트까지 같다.
// - 러스트 판(vanilla-engine) tests/litmaterial.rs 가 같은 장면과 같은 기준이다.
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
		response.end("<!doctype html><title>litmaterial</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
		const { ToonMaterial, ToonRenderer, LitMaterial, Material, UnlitMaterial, MeshBuilder, ShaderProgram, SkinnedModel, SkinnedModelRenderer, createBoxGeometry, DrawQueue3D, ShadowAtlas, ShadowMap, Matrix4, Vector3 } = await import("/import.js");
		const WIDTH = 160;
		const HEIGHT = 120;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false });
		gl.getExtension("EXT_color_buffer_float");
		const colorTexture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, colorTexture);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, WIDTH, HEIGHT);
		const depthRenderbuffer = gl.createRenderbuffer();
		gl.bindRenderbuffer(gl.RENDERBUFFER, depthRenderbuffer);
		gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, WIDTH, HEIGHT);
		const framebuffer = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTexture, 0);
		gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRenderbuffer);
		const isFramebufferComplete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
		const renderer = new ToonRenderer(gl);
		renderer.setHdrOutput(true);
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 5, 0), Vector3.create(0, 0, 0), Vector3.create(0, 0, -1));
		const projectionMatrix = Matrix4.createOrthographic(-4, 4, -3, 3, 0.1, 20);
		const buildBox = (width, height, depth) => {
			const builder = new MeshBuilder();
			builder.addPart(createBoxGeometry(width, height, depth), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
			return renderer.createMesh(builder.readArrays());
		};
		const plateMesh = buildBox(1.2, 0.1, 1.2);
		const floorMesh = buildBox(8, 0.1, 6);
		const halfFloorMesh = buildBox(4, 0.1, 6);
		const casterMesh = buildBox(0.4, 0.4, 0.4);
		const boxMesh = buildBox(0.5, 0.5, 0.5);
		const floorMatrix = Matrix4.createTranslation(0, -0.05, 0);
		const bindTarget = () => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.viewport(0, 0, WIDTH, HEIGHT);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		};
		const readTarget = () => {
			const pixels = new Float32Array(WIDTH * HEIGHT * 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.FLOAT, pixels);
			return pixels;
		};
		const readPixel = (pixels, x, z) => {
			const offset = (Math.floor((3 - z) / 0.05) * WIDTH + Math.floor((x + 4) / 0.05)) * 4;
			return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
		};
		const drawFrame = (callback) => {
			bindTarget();
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			callback();
			renderer.endFrame();
			return readTarget();
		};
		const output = { isFramebufferComplete, gridList: [], pointList: [], shadowList: [] };

		// 1. 금속과 거칠기의 격자.
		renderer.setPointLights([]);
		for (const isEnergyNormalized of [false, true]) {
			renderer.setLightModel({ isEnergyNormalized });
			for (const sunDirection of [[-0.3, -1, -0.2], [-0.02, -1, 0.01]]) {
				renderer.setLight(sunDirection, [1.2, 1.1, 0.9], [0.3, 0.35, 0.4], [0.1, 0.1, 0.1]);
				const plateList = [];
				const pixels = drawFrame(() => {
					[0, 0.25, 0.5, 0.75, 1].forEach((metallic, column) => {
						[0.1, 0.35, 0.65, 1].forEach((roughness, row) => {
							const material = new LitMaterial({ baseColorFactor: [0.8, 0.45, 0.2], metallicFactor: metallic, roughnessFactor: roughness });
							const position = [-3 + column * 1.5, -2.1 + row * 1.4];
							renderer.drawMesh(plateMesh, Matrix4.createTranslation(position[0], -0.05, position[1]), { material });
							plateList.push({ metallic, roughness, position });
						});
					});
				});
				output.gridList.push({ isEnergyNormalized, sunDirection, plateList: plateList.map((plate) => ({ metallic: plate.metallic, roughness: plate.roughness, color: readPixel(pixels, plate.position[0], plate.position[1]) })) });
			}
		}
		renderer.setLightModel({ isEnergyNormalized: false });

		// 2. 점광의 거리 감쇠와 스포트라이트의 원뿔.
		const floorMaterial = new LitMaterial({ baseColorFactor: [0.8, 0.45, 0.2], metallicFactor: 0.25, roughnessFactor: 0.65 });
		const sampleList = [0.025, 0.525, 1.025, 1.525, 2.025, 2.825, 3.525];
		renderer.setLight([0, -1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		const pointLightCaseList = [
			{ position: [0, 1, 0], color: [1, 0.9, 0.8], intensity: 2, range: 3, decay: 2, rangeExponent: 4, wrap: 0 },
			{ position: [0, 1, 0], color: [1, 0.9, 0.8], intensity: 2, range: 3, decay: 0, rangeExponent: 4, wrap: 0 },
			{ position: [0, 1, 0], color: [1, 0.9, 0.8], intensity: 2, range: 0, decay: 2, rangeExponent: 4, wrap: 0 },
			{ position: [0, 1, 0], color: [1, 0.9, 0.8], intensity: 2, range: 3, decay: 1, rangeExponent: 2, wrap: 0 },
			{ position: [0, 3, 0], color: [1, 0.9, 0.8], intensity: 6, range: 8, decay: 2, rangeExponent: 4, wrap: 0, direction: [0, -1, 0], innerConeAngle: 0.3, outerConeAngle: 0.6 },
		];
		for (const pointLight of pointLightCaseList) {
			renderer.setPointLights([pointLight]);
			const pixels = drawFrame(() => {
				renderer.drawMesh(floorMesh, floorMatrix, { material: floorMaterial });
			});
			output.pointList.push({ pointLight, sampleList: sampleList.map((x) => ({ x, color: readPixel(pixels, x, 0.025) })) });
		}

		// 3. 점광과 스포트라이트의 그림자. (빛 (-2, 2, 0), 상자 (-1, 1, 0) 의 그림자는 바닥의 원점)
		const shadowAtlas = new ShadowAtlas(gl, 1024, 256);
		const casterMatrix = Matrix4.createTranslation(-1, 1, 0);
		for (const direction of [null, [1, -1, 0]]) {
			const pointLight = { position: [-2, 2, 0], color: [1, 1, 1], intensity: 6, range: 9, decay: 2, wrap: 0, castsShadow: true };
			if (direction !== null) {
				pointLight.direction = direction;
				pointLight.innerConeAngle = 0.5;
				pointLight.outerConeAngle = 0.7;
			}
			renderer.setPointLights([pointLight]);
			const pixelsList = [];
			for (const isCasterDrawn of [false, true]) {
				shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
				renderer.beginShadowAtlasPass(shadowAtlas);
				for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
					renderer.setShadowAtlasTile(shadowAtlas, tileIndex);
					if (isCasterDrawn) {
						renderer.drawMesh(casterMesh, casterMatrix, { material: floorMaterial });
					}
				}
				renderer.endShadowPass();
				renderer.setLocalShadows(shadowAtlas, 1);
				pixelsList.push(drawFrame(() => {
					renderer.drawMesh(floorMesh, floorMatrix, { material: floorMaterial });
				}));
			}
			output.shadowList.push({ plainCenter: readPixel(pixelsList[0], 0.025, 0.025), shadowCenter: readPixel(pixelsList[1], 0.025, 0.025), plainOutside: readPixel(pixelsList[0], 0.025, 1.025), shadowOutside: readPixel(pixelsList[1], 0.025, 1.025) });
		}
		renderer.setLocalShadows(null);
		renderer.setPointLights([]);

		// 4. 텍스처, 섞기, 알파 시험. (텍스처는 한 색, 바탕색 텍스처의 알파는 0.4)
		const createSolid = (color, isColorData) => renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([...color, ...color, ...color, ...color]) }, { isColorData, isMipmapped: false });
		const textureList = [createSolid([188, 128, 90, 102], true), createSolid([255, 128, 191, 255], false), createSolid([128, 128, 128, 255], false), createSolid([90, 128, 188, 255], true)];
		renderer.setLight([-0.3, -1, -0.2], [1.2, 1.1, 0.9], [0.3, 0.35, 0.4], [0.1, 0.1, 0.1]);
		const texturedMaterial = new LitMaterial({ metallicFactor: 1, roughnessFactor: 1, emissiveFactor: [0.5, 0.5, 0.5], baseColorTexture: textureList[0], metallicRoughnessTexture: textureList[1], occlusionTexture: textureList[2], emissiveTexture: textureList[3] });
		const blendMaterial = new LitMaterial({ baseColorFactor: [0.8, 0.45, 0.2], metallicFactor: 0.25, roughnessFactor: 0.65, opacity: 0.5 });
		const alphaTestMaterial = new LitMaterial({ baseColorTexture: textureList[0] });
		alphaTestMaterial.setAlphaCutoff(0.5);
		const texturePixels = drawFrame(() => {
			renderer.drawMesh(floorMesh, Matrix4.createTranslation(0, -1, 0), { material: new UnlitMaterial({ baseColorFactor: [0.2, 0.4, 0.6] }) });
			renderer.drawMesh(plateMesh, Matrix4.createTranslation(-2, -0.05, 0), { material: texturedMaterial });
			renderer.drawMesh(plateMesh, Matrix4.createTranslation(2, -0.05, 0), { material: alphaTestMaterial });
			renderer.drawMesh(plateMesh, Matrix4.createTranslation(0, -0.05, 0), { material: blendMaterial });
		});
		output.textured = readPixel(texturePixels, -1.975, 0.025);
		output.blended = readPixel(texturePixels, 0.025, 0.025);
		output.alphaTested = readPixel(texturePixels, 2.025, 0.025);

		// 9. 거리 안개. (카메라에서 바닥 가운데까지 거리 5)
		const fogEnvironment = renderer.getLightSet().getLightEnvironment();
		const perspectiveMatrix = Matrix4.createPerspective(2 * Math.atan(0.6), WIDTH / HEIGHT, 0.1, 20);
		const fogUnlitMaterial = new UnlitMaterial({ baseColorFactor: [0.9, 0.1, 0.2] });
		const clearMaterial = new LitMaterial({ baseColorFactor: [0.8, 0.45, 0.2] });
		clearMaterial.setReceivesFog(false);
		const drawFog = () => {
			bindTarget();
			renderer.beginFrameWithMatrices(viewMatrix, perspectiveMatrix);
			renderer.drawMesh(plateMesh, Matrix4.createTranslation(-2, -0.05, 0), { material: floorMaterial });
			renderer.drawMesh(plateMesh, Matrix4.createTranslation(0, -0.05, 0), { material: fogUnlitMaterial });
			renderer.drawMesh(plateMesh, Matrix4.createTranslation(2, -0.05, 0), { material: clearMaterial });
			renderer.drawMesh(plateMesh, Matrix4.createTranslation(0, -0.05, 2), {});
			renderer.endFrame();
			const pixels = readTarget();
			return { lit: readPixel(pixels, -1.975, 0.025), unlit: readPixel(pixels, 0.025, 0.025), clear: readPixel(pixels, 2.025, 0.025), toon: readPixel(pixels, 0.025, 2.025) };
		};
		output.fogNone = drawFog();
		fogEnvironment.setFog([0.3, 0.5, 0.7], 1, 2);
		output.fogFull = drawFog();
		fogEnvironment.setFog([0.3, 0.5, 0.7], 0, 10);
		output.fogHalf = drawFog();
		fogEnvironment.clearFog();

		// 5. 섞인 장면. (해 (1, -1, 0) 이라 높이 1.5 의 상자 그림자는 x + 1.5)
		renderer.setLight([1, -1, 0], [1, 0.95, 0.9], [0.2, 0.22, 0.25], [0.1, 0.1, 0.1]);
		renderer.setPointLights([{ position: [0, 2, 0], color: [0.4, 0.5, 1], intensity: 1, range: 6 }]);
		const shadowMap = new ShadowMap(gl, 1024);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(1, -1, 0), 6, 0.1, 20);
		renderer.setShadow(shadowMap, 1);
		const unlitMaterial = new UnlitMaterial({ baseColorFactor: [0.05, 0.5, 0.9] });
		const quietMaterial = new LitMaterial({ baseColorFactor: [0.7, 0.7, 0.75], roughnessFactor: 0.4 });
		quietMaterial.setCastsShadow(false);
		const boxMaterial = new LitMaterial({ baseColorFactor: [0.7, 0.7, 0.75], roughnessFactor: 0.4 });
		const buildScene = (isBoxDrawn, isMaterialBodyDrawn) => {
			const queue = new DrawQueue3D();
			queue.addMesh(halfFloorMesh, Matrix4.createTranslation(2, -0.05, 0), { material: floorMaterial, isBodyDrawn: isMaterialBodyDrawn });
			queue.addMesh(halfFloorMesh, Matrix4.createTranslation(-2, -0.05, 0), { tintColor: [0.8, 0.8, 0.8, 1] });
			if (isBoxDrawn) {
				queue.addMesh(boxMesh, Matrix4.createTranslation(0.7, 1.5, -1.5), { tintColor: [1, 0.7, 0.6, 1] });
				queue.addMesh(boxMesh, Matrix4.createTranslation(-3.3, 1.5, -1.5), { material: boxMaterial, isBodyDrawn: isMaterialBodyDrawn });
				queue.addMesh(boxMesh, Matrix4.createTranslation(0.7, 1.5, 1.5), { material: unlitMaterial, isBodyDrawn: isMaterialBodyDrawn });
				queue.addMesh(boxMesh, Matrix4.createTranslation(-3.3, 1.5, 1.5), { material: quietMaterial, isBodyDrawn: isMaterialBodyDrawn });
			}
			return queue;
		};
		const drawQueue = (queue) => {
			queue.drawShadows(renderer, shadowMap);
			bindTarget();
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			return readTarget();
		};
		const plainPixels = drawQueue(buildScene(false, true));
		const prewarmQueue = buildScene(true, true);
		const prewarm = renderer.prewarmDrawQueue(prewarmQueue);
		await prewarm.wait();
		output.isPrewarmReady = prewarm.isReady();
		const scenePixels = drawQueue(prewarmQueue);
		const toonOnlyPixels = drawQueue(buildScene(true, false));
		output.scene = {};
		for (const [name, x, z] of [["toonOnLit", 2.225, -1.475], ["litOnToon", -1.775, -1.475], ["unlitOnLit", 2.225, 1.525], ["quietOnToon", -1.775, 1.525], ["litOpen", 3.525, 0.025], ["toonOpen", -0.475, 0.025], ["unlitTop", 0.725, 1.525]]) {
			output.scene[name] = { plain: readPixel(plainPixels, x, z), drawn: readPixel(scenePixels, x, z) };
		}
		output.toonDifferentCount = 0;
		output.toonComparedCount = 0;
		for (let row = 0; row < HEIGHT; ++row) {
			for (let column = 0; column < WIDTH / 2; ++column) {
				const x = (column + 0.5) * 0.05 - 4;
				const z = 3 - (row + 0.5) * 0.05;
				if (Math.abs(x + 3.3) < 0.3 && Math.abs(Math.abs(z) - 1.5) < 0.3) {
					continue;
				}
				const offset = (row * WIDTH + column) * 4;
				output.toonComparedCount++;
				if (scenePixels[offset] !== toonOnlyPixels[offset] || scenePixels[offset + 1] !== toonOnlyPixels[offset + 1] || scenePixels[offset + 2] !== toonOnlyPixels[offset + 2] || scenePixels[offset + 3] !== toonOnlyPixels[offset + 3]) {
					output.toonDifferentCount++;
				}
			}
		}

		// 6. 인스턴싱.
		renderer.setShadow(null);
		const instanceList = [];
		for (let index = 0; index < 8; ++index) {
			const modelMatrix = Matrix4.createTranslation(-3 + (index % 4) * 2, 0.2, index < 4 ? -1.2 : 1.2);
			modelMatrix.multiply(Matrix4.createRotationY(index * 0.3));
			instanceList.push({ modelMatrix, tintColor: [1, 0.5 + index * 0.05, 0.9 - index * 0.06, 1] });
		}
		const instanceData = new Float32Array(instanceList.length * 20);
		instanceList.forEach((instance, index) => {
			instanceData.set(instance.modelMatrix.getElements(), index * 20);
			instanceData.set(instance.tintColor, index * 20 + 16);
		});
		const instanceBuffer = renderer.createInstanceBuffer(renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }]), instanceData);
		const drawInstanceQueue = (callback) => {
			const queue = new DrawQueue3D();
			callback(queue);
			bindTarget();
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			return { pixels: readTarget(), drawCallCount: renderer.getFrameStatistics().drawCallCount };
		};
		const directPixels = drawFrame(() => {
			for (const instance of instanceList) {
				renderer.drawMesh(boxMesh, instance.modelMatrix, { material: boxMaterial, tintColor: instance.tintColor });
			}
		});
		const plainDirectPixels = drawFrame(() => {
			for (const instance of instanceList) {
				renderer.drawMesh(boxMesh, instance.modelMatrix, { material: boxMaterial });
			}
		});
		const instancePathList = {
			queued: drawInstanceQueue((queue) => instanceList.forEach((instance) => queue.addMesh(boxMesh, instance.modelMatrix, { material: boxMaterial, tintColor: instance.tintColor }))),
			batched: drawInstanceQueue((queue) => instanceList.forEach((instance) => queue.addMesh(boxMesh, instance.modelMatrix, { material: boxMaterial }))),
			instanced: drawInstanceQueue((queue) => queue.addMeshInstanced(boxMesh, instanceList, { material: boxMaterial })),
			buffered: drawInstanceQueue((queue) => queue.addMeshInstanceBuffer(boxMesh, instanceBuffer, instanceList.length, { material: boxMaterial })),
		};
		output.instanceList = {};
		output.instanceLitCount = 0;
		for (let index = 0; index < directPixels.length; index += 4) {
			output.instanceLitCount += directPixels[index] > 0.01 ? 1 : 0;
		}
		for (const [name, drawn] of Object.entries(instancePathList)) {
			// batched 는 틴트가 없어(틴트가 다르면 묶이지 않는다) 틴트 없이 하나씩 그린 것과 견준다.
			const expectedPixels = name === "batched" ? plainDirectPixels : directPixels;
			let differentCount = 0;
			let maximumDifference = 0;
			for (let index = 0; index < expectedPixels.length; ++index) {
				const difference = Math.abs(drawn.pixels[index] - expectedPixels[index]);
				differentCount += difference > 0 ? 1 : 0;
				maximumDifference = Math.max(maximumDifference, difference);
			}
			output.instanceList[name] = { differentCount, maximumDifference, drawCallCount: drawn.drawCallCount };
		}
		renderer.deleteInstanceBuffer(instanceBuffer);

		// 미리 짓기: prepareMaterial 이 첫 그리기가 쓰는 변형을 짓는다. (바탕 텍스처의 알파를 읽는 재질에 읽지 않는 변형을 짓지 않는다)
		const preparedRenderer = new ToonRenderer(gl);
		const preparedMaterial = new LitMaterial({ name: "prepared", baseColorTexture: textureList[1] });
		const preparedBuilder = new MeshBuilder();
		preparedBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const preparedMesh = preparedRenderer.createMesh(preparedBuilder.readArrays());
		preparedRenderer.prepareMaterial(preparedMaterial);
		const originalLinkProgram = gl.linkProgram.bind(gl);
		output.preparedLinkCount = 0;
		gl.linkProgram = (linkedProgram) => {
			output.preparedLinkCount += 1;
			originalLinkProgram(linkedProgram);
		};
		preparedRenderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0, 0), Vector3.up()), Matrix4.createPerspective(0.9, WIDTH / HEIGHT, 0.1, 50));
		preparedRenderer.drawMesh(preparedMesh, Matrix4.createIdentity(), { material: preparedMaterial });
		preparedRenderer.endFrame();
		gl.linkProgram = originalLinkProgram;
		preparedRenderer.destroy();

		// 7. 옛 Material 과 스킨 모형.
		output.isSameClass = Material === LitMaterial;
		const program = new ShaderProgram(gl, "#version 300 es\nin vec3 vertexPosition;\nvoid main() {\n\tgl_Position = vec4(vertexPosition, 1.0);\n}\n", "#version 300 es\nprecision highp float;\nuniform vec3 baseColorFactor;\nuniform float metallicFactor;\nuniform float roughnessFactor;\nuniform vec3 emissiveFactor;\nuniform sampler2D detailTexture;\nout vec4 outputColor;\nvoid main() {\n\toutputColor = vec4(baseColorFactor + emissiveFactor, metallicFactor * roughnessFactor) * texture(detailTexture, vec2(0.5));\n}\n");
		const oldMaterial = new Material(gl, program);
		oldMaterial.setBaseColorFactor([0.2, 0.4, 0.6]);
		oldMaterial.setTexture("detailTexture", 9, textureList[1]);
		const oldInstance = oldMaterial.createInstance();
		oldInstance.setBaseColorFactor([0.9, 0.1, 0.1]);
		program.useProgram();
		oldMaterial.apply();
		output.oldMaterial = {
			baseColorFactor: Array.from(gl.getUniform(program.getProgram(), program.getUniformLocation("baseColorFactor"))),
			metallicFactor: gl.getUniform(program.getProgram(), program.getUniformLocation("metallicFactor")),
			roughnessFactor: gl.getUniform(program.getProgram(), program.getUniformLocation("roughnessFactor")),
			detailUnit: gl.getUniform(program.getProgram(), program.getUniformLocation("detailTexture")),
			cullMode: oldMaterial.getCullMode(),
			isProgramKept: oldMaterial.getShaderProgram() === program && oldInstance.getShaderProgram() === program,
			instanceBaseColorFactor: oldInstance.getBaseColorFactor(),
		};
		oldInstance.destroy();
		oldMaterial.destroy();
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const fox = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", skinnedRenderer);
		fox.playAnimation("Walk", 0);
		fox.update(0.4);
		const foxViewMatrix = Matrix4.createLookAt(Vector3.create(110, 50, 0), Vector3.create(0, 40, 0), Vector3.up());
		const foxMatrix = Matrix4.createPerspective(Math.PI / 3, WIDTH / HEIGHT, 0.1, 2000);
		foxMatrix.multiply(foxViewMatrix);
		skinnedRenderer.setSunDirection(0.45, 0.76, 0.47);
		skinnedRenderer.setFogRange(300, 800);
		const drawFox = () => {
			bindTarget();
			gl.enable(gl.DEPTH_TEST);
			skinnedRenderer.draw(fox, foxMatrix.getElements(), Matrix4.createIdentity().getElements(), 110, 50, 0);
			const pixels = readTarget();
			let count = 0;
			const sum = [0, 0, 0];
			for (let index = 0; index < pixels.length; index += 4) {
				if (pixels[index] + pixels[index + 1] + pixels[index + 2] > 0) {
					count++;
					sum[0] += pixels[index];
					sum[1] += pixels[index + 1];
					sum[2] += pixels[index + 2];
				}
			}
			return { count, sum };
		};
		output.fox = drawFox();
		const greenMaterial = new LitMaterial({ baseColorFactor: [0, 0.6, 0], metallicFactor: 0, roughnessFactor: 0.9 });
		for (let drawableIndex = 0; drawableIndex < fox.getDrawableList().length; ++drawableIndex) {
			fox.setMaterial(drawableIndex, greenMaterial);
		}
		output.greenFox = drawFox();
		// 8. 스킨 모형의 점광과 그림자. (빛 (110, 90, 0), 벽은 빛과 여우 사이의 x 70)
		const foxEnvironment = skinnedRenderer.getLightEnvironment();
		foxEnvironment.setPointLights([{ position: [110, 90, 0], color: [1, 1, 1], intensity: 1, range: 400, decay: 0, castsShadow: true }]);
		output.litFox = drawFox();
		const wallMatrix = Matrix4.createTranslation(70, 65, 0);
		wallMatrix.multiply(Matrix4.createScale(10, 240, 240));
		shadowAtlas.updateLights(foxEnvironment.getPointLights());
		renderer.beginShadowAtlasPass(shadowAtlas);
		for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
			renderer.setShadowAtlasTile(shadowAtlas, tileIndex);
			renderer.drawMesh(boxMesh, wallMatrix, { material: boxMaterial });
		}
		renderer.endShadowPass();
		foxEnvironment.setShadowAtlas(shadowAtlas, 1);
		output.shadowedFox = drawFox();
		foxEnvironment.setShadowAtlas(null);
		foxEnvironment.setPointLights([]);
		output.plainFox = drawFox();
		// 10. 줄바꿈 없이 끝나는 셰이더 조각.
		renderer.setLight([-0.3, -1, -0.2], [1.2, 1.1, 0.9], [0.3, 0.35, 0.4], [0.1, 0.1, 0.1]);
		const readChunks = (surfaceType, lightingType) => ({
			uniformChunk: "uniform float unusedValue; // unusedValue",
			surfaceChunk: "void applySurface(inout " + surfaceType + " surface) {} // applySurface",
			lightChunk: "void applyLight(" + surfaceType + " surface, inout " + lightingType + " lighting) {} // applyLight",
			vertexChunk: "void applyVertex(inout ToonVertex vertex) {} // applyVertex",
		});
		const drawPlate = (material) => drawFrame(() => {
			renderer.drawMesh(plateMesh, Matrix4.createTranslation(0, -0.05, 0), material !== null ? { material } : {});
		});
		const litOptions = { baseColorFactor: [0.8, 0.45, 0.2], metallicFactor: 0.25, roughnessFactor: 0.65 };
		const unlitOptions = { baseColorFactor: [0.8, 0.45, 0.2] };
		output.chunkList = [
			["toon", null, new ToonMaterial(readChunks("ToonSurface", "ToonLighting"))],
			["lit", new LitMaterial(litOptions), new LitMaterial({ ...litOptions, ...readChunks("Surface", "Lighting") })],
			["unlit", new UnlitMaterial(unlitOptions), new UnlitMaterial({ ...unlitOptions, ...readChunks("Surface", "Lighting") })],
		].map(([name, plainMaterial, chunkMaterial]) => {
			const plainPixels = drawPlate(plainMaterial);
			const chunkPixels = drawPlate(chunkMaterial);
			return { name, center: readPixel(plainPixels, 0, 0), differentCount: plainPixels.reduce((count, value, index) => count + (value !== chunkPixels[index] ? 1 : 0), 0) };
		});

		output.error = gl.getError();
		renderer.destroy();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

//==============================================================================
// PBR 직접 빛의 CPU 셈. (노멀과 시선은 (0, 1, 0), litshader.js 의 evaluateDirectWithCosine 과 같은 식)
//==============================================================================
function evaluateDirect(baseColor, metallic, roughness, lightDirection, lightColor) {
	const length = Math.hypot(...lightDirection);
	const direction = lightDirection.map((value) => value / length);
	const halfVector = [direction[0], direction[1] + 1, direction[2]];
	const halfLength = Math.hypot(...halfVector);
	const normalDotLight = Math.max(direction[1], 0);
	const normalDotHalf = halfVector[1] / halfLength;
	const alpha = roughness * roughness;
	const alphaSquared = alpha * alpha;
	const denominator = normalDotHalf * normalDotHalf * (alphaSquared - 1) + 1;
	const distribution = alphaSquared / (Math.PI * denominator * denominator);
	const geometryK = alpha * 0.5;
	const geometry = normalDotLight / (normalDotLight * (1 - geometryK) + geometryK);
	return baseColor.map((channel, index) => {
		const fresnelBase = 0.04 * (1 - metallic) + channel * metallic;
		const fresnel = fresnelBase + (1 - fresnelBase) * Math.pow(1 - normalDotHalf, 5);
		const specular = fresnel * distribution * geometry / Math.max(4 * normalDotLight, 0.0001);
		const diffuse = channel * (1 - metallic) * (1 - fresnel) / Math.PI;
		return (diffuse + specular) * lightColor[index] * normalDotLight;
	});
}

//==============================================================================
// 화소가 기준에 닿는지. (상대 차이 tolerance 나 절대 차이 0.002 안, 가장 큰 상대 차이를 돌려준다)
//==============================================================================
function checkColor(actual, expected, tolerance, message) {
	let maximumError = 0;
	for (let index = 0; index < 3; ++index) {
		const difference = Math.abs(actual[index] - expected[index]);
		maximumError = Math.max(maximumError, difference / Math.max(expected[index], 0.05));
		check(difference <= Math.max(expected[index] * tolerance, 0.002), message + " (" + actual.join(", ") + " 기대 " + expected.join(", ") + ")");
	}
	return maximumError;
}

checkEqual(result.error, 0, "GL 오류 없음");
check(result.isFramebufferComplete, "실수 판을 지음");

// 1.
const baseColor = [0.8, 0.45, 0.2];
const skyColor = [0.3, 0.35, 0.4];
let gridError = 0;
for (const grid of result.gridList) {
	checkEqual(grid.plateList.length, 20, "격자의 판 수");
	const colorScale = grid.isEnergyNormalized ? 1 : Math.PI;
	const indirectScale = grid.isEnergyNormalized ? 1 / Math.PI : 1;
	for (const plate of grid.plateList) {
		const direct = evaluateDirect(baseColor, plate.metallic, plate.roughness, grid.sunDirection.map((value) => -value), [1.2, 1.1, 0.9].map((value) => value * colorScale));
		const expected = direct.map((value, index) => value + baseColor[index] * skyColor[index] * indirectScale);
		gridError = Math.max(gridError, checkColor(plate.color, expected, 0.015, "금속 " + plate.metallic + " 거칠기 " + plate.roughness + " 해 " + grid.sunDirection.join(" ") + " ÷π " + grid.isEnergyNormalized));
	}
}

// 2.
let pointError = 0;
for (const point of result.pointList) {
	const pointLight = point.pointLight;
	for (const sample of point.sampleList) {
		const toLight = [pointLight.position[0] - sample.x, pointLight.position[1], pointLight.position[2] - 0.025];
		const distance = Math.hypot(...toLight);
		let falloff = pointLight.range > 0 ? Math.pow(Math.min(Math.max(1 - Math.pow(distance / pointLight.range, pointLight.rangeExponent), 0), 1), 2) : 1;
		falloff /= pointLight.decay > 0 ? Math.max(Math.pow(distance, pointLight.decay), 0.01) : 1;
		if (pointLight.direction !== undefined) {
			const cosine = toLight[1] / distance;
			const outerCosine = Math.cos(pointLight.outerConeAngle);
			const angular = Math.min(Math.max((cosine - outerCosine) / (Math.cos(pointLight.innerConeAngle) - outerCosine), 0), 1);
			falloff *= angular * angular;
		}
		const expected = evaluateDirect(baseColor, 0.25, 0.65, toLight, pointLight.color.map((value) => value * pointLight.intensity * falloff * Math.PI));
		pointError = Math.max(pointError, checkColor(sample.color, expected, 0.015, "점광 " + JSON.stringify(pointLight) + " x " + sample.x));
	}
}
checkEqual(result.pointList[0].sampleList[6].color.join(","), "0,0,0", "range 밖은 빛이 없음");
checkEqual(result.pointList[4].sampleList[6].color.join(","), "0,0,0", "원뿔 밖은 빛이 없음");
check(result.pointList[4].sampleList[0].color[0] > 0.1, "원뿔 안은 밝음");

// 3.
result.shadowList.forEach((shadow, index) => {
	const name = index === 0 ? "점광" : "스포트라이트";
	check(shadow.plainCenter[0] > 0.05, name + " 이 바닥을 비춤 (" + shadow.plainCenter[0] + ")");
	check(shadow.shadowCenter[0] < shadow.plainCenter[0] * 0.02, name + " 그림자 가운데는 빛이 없음 (" + shadow.plainCenter[0] + " → " + shadow.shadowCenter[0] + ")");
	checkColor(shadow.shadowOutside, shadow.plainOutside, 0.002, name + " 그림자 밖은 그대로");
});

// 4. (감마 색 공간이라 색 텍스처는 2.2 거듭제곱으로 푼다)
const texturedBase = [188, 128, 90].map((value) => Math.pow(value / 255, 2.2));
const texturedDirect = evaluateDirect(texturedBase, 191 / 255, 128 / 255, [0.3, 1, 0.2], [1.2, 1.1, 0.9].map((value) => value * Math.PI));
const texturedExpected = texturedDirect.map((value, index) => value + texturedBase[index] * skyColor[index] * (128 / 255) + 0.5 * Math.pow([90, 128, 188][index] / 255, 2.2));
// 바탕색 텍스처의 알파 0.4 는 불투명도다. (메시 꼴은 재질의 불투명도와 섞는 방식으로만 비침을 가르니 불투명하게 그려진다)
const texturedError = checkColor(result.textured, texturedExpected, 0.015, "텍스처를 입힌 판");
const blendedDirect = evaluateDirect(baseColor, 0.25, 0.65, [0.3, 1, 0.2], [1.2, 1.1, 0.9].map((value) => value * Math.PI));
checkColor(result.blended, blendedDirect.map((value, index) => (value + baseColor[index] * skyColor[index]) * 0.5 + [0.2, 0.4, 0.6][index] * 0.5), 0.015, "불투명도 0.5 는 뒤의 색과 반씩 섞임");
checkColor(result.alphaTested, [0.2, 0.4, 0.6], 0.002, "알파 시험이 버린 자리는 뒤의 Unlit 색");

// 9.
checkColor(result.fogFull.lit, [0.3, 0.5, 0.7], 0.002, "끝 거리를 넘은 Lit 은 안개 색");
checkColor(result.fogFull.unlit, [0.3, 0.5, 0.7], 0.002, "끝 거리를 넘은 Unlit 은 안개 색");
checkColor(result.fogHalf.unlit, [0.6, 0.3, 0.45], 0.002, "안개에 반쯤 든 Unlit 은 반씩 섞임");
checkEqual(result.fogFull.clear.join(","), result.fogNone.clear.join(","), "안개 받음을 끈 재질은 그대로");
checkEqual(result.fogFull.toon.join(","), result.fogNone.toon.join(","), "툰은 안개를 받지 않음");
check(result.fogNone.toon[0] > 0.05 && result.fogNone.lit[0] > 0.05, "안개 없는 판이 그려짐");

// 5.
const scene = result.scene;
check(result.isPrewarmReady, "섞인 장면의 미리 짓기가 끝남");
for (const name of ["toonOnLit", "litOnToon", "unlitOnLit"]) {
	check(scene[name].drawn[0] < scene[name].plain[0] * 0.75, name + " 그림자가 드리움 (" + scene[name].plain[0] + " → " + scene[name].drawn[0] + ")");
}
for (const name of ["quietOnToon", "litOpen", "toonOpen"]) {
	checkEqual(scene[name].drawn.join(","), scene[name].plain.join(","), name + " 은 그대로");
}
checkColor(scene.unlitTop.drawn, [0.05, 0.5, 0.9], 0.002, "Unlit 은 정한 색 그대로");
check(result.toonComparedCount > 9000, "툰 화소를 견줌 (" + result.toonComparedCount + ")");
checkEqual(result.toonDifferentCount, 0, "Lit 과 Unlit 의 몸을 빼도 툰 화소가 바이트까지 같음");

// 6.
check(result.instanceLitCount > 500, "인스턴스 여덟이 그려짐 (" + result.instanceLitCount + ")");
for (const name of ["queued", "batched", "instanced", "buffered"]) {
	checkEqual(result.instanceList[name].differentCount, 0, name + " 가 하나씩 그린 것과 바이트까지 같음 (가장 큰 차이 " + result.instanceList[name].maximumDifference + ")");
}
checkEqual(result.instanceList.instanced.drawCallCount, 1, "addMeshInstanced 는 드로우콜 하나");
checkEqual(result.instanceList.buffered.drawCallCount, 1, "addMeshInstanceBuffer 는 드로우콜 하나");
checkEqual(result.instanceList.batched.drawCallCount, 1, "같은 재질과 같은 꼴의 addMesh 는 드로우콜 하나로 묶임");

// 7.
check(result.isSameClass, "Material 은 LitMaterial 과 같은 클래스");
checkEqual(result.oldMaterial.baseColorFactor.map((value) => value.toFixed(3)).join(","), "0.200,0.400,0.600", "옛 Material 의 바탕색 유니폼");
checkEqual(result.oldMaterial.metallicFactor, 1, "옛 Material 의 메탈릭은 1");
checkEqual(result.oldMaterial.roughnessFactor, 1, "옛 Material 의 러프니스는 1");
checkEqual(result.oldMaterial.detailUnit, 9, "setTexture 의 유닛");
checkEqual(result.oldMaterial.cullMode, "off", "옛 Material 은 양면");
check(result.oldMaterial.isProgramKept, "참조 셰이더 프로그램을 그대로 쥠");
checkEqual(result.oldMaterial.instanceBaseColorFactor.join(","), "0.9,0.1,0.1", "createInstance 사본의 값");
check(result.fox.count > 1000, "여우가 그려짐 (" + result.fox.count + ")");
checkEqual(result.greenFox.count, result.fox.count, "값으로 지은 LitMaterial 을 걸어도 같은 자리에 그려짐");
check(result.greenFox.sum[1] > result.greenFox.sum[0] * 2 && result.greenFox.sum[1] > result.greenFox.sum[2] * 2, "여우가 초록 (" + result.greenFox.sum.join(", ") + ")");
const foxLight = result.litFox.sum[1] - result.greenFox.sum[1];
check(foxLight > result.greenFox.sum[1] * 0.2, "점광이 여우를 밝힘 (" + result.greenFox.sum[1] + " → " + result.litFox.sum[1] + ")");
check(result.shadowedFox.sum[1] - result.greenFox.sum[1] < foxLight * 0.02, "벽 뒤의 여우에는 점광이 닿지 않음 (" + result.shadowedFox.sum[1] + ")");
checkEqual(result.plainFox.sum.join(","), result.greenFox.sum.join(","), "점광을 빼면 처음 화면");
// 10.
for (const chunk of result.chunkList) {
	check(chunk.center[0] > 0.1, chunk.name + " 판이 그려짐 (" + chunk.center.join(", ") + ")");
	checkEqual(chunk.differentCount, 0, chunk.name + " 의 줄바꿈 없이 끝나는 조각이 지어지고 화면은 조각 없이 그린 것과 같음");
}
console.log("litmaterialchrome: 격자 " + gridError.toFixed(5) + ", 점광 " + pointError.toFixed(5) + ", 텍스처 " + texturedError.toFixed(5) + ", 그림자 " + JSON.stringify(result.shadowList.map((shadow) => [shadow.plainCenter[0], shadow.shadowCenter[0]])) + ", 인스턴스 " + JSON.stringify(result.instanceList) + ", 여우 " + JSON.stringify([result.greenFox.sum[1], result.litFox.sum[1], result.shadowedFox.sum[1]]));
checkEqual(result.preparedLinkCount, 0, "prepareMaterial 뒤 첫 그리기가 짓는 프로그램");
finish("litmaterialchrome");

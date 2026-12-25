//==============================================================================
// 옛 겉모습 Lit 재질과 스킨 모형 렌더러의 공통 그리기 길 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/legacylitmaterialchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 같은 장면을 두 렌더러로 그려 견준다.
//   전용 셰이더: "vanilla/lit" 을 준 SkinnedModelRenderer(유니폼을 걸어 그린다), 공통 길: 셰이더를 주지 않은 SkinnedModelRenderer(LegacyLitMaterial 로 그린다).
// - 1. 같음: 여우(노멀 없음), 마네킹(텍스처와 노멀 맵), 모프와 재질 둘인 모형을 그림자 거르기 셋, 추가 빛과 점광 그림자, 캐릭터 칸과 그림자 꿰뚫음, 환경맵과 프로브와 라이트맵, 카메라 상대, 재질의 스텐실과 차례와 컷아웃까지 그려 화면이 바이트까지 같다.
//   그리고 난 뒤의 GL 상태(프레임버퍼, 뷰포트, 섞기, 깊이, 면 버리기, 스텐실)도 같다.
// - 2. 더 받는 것: 꼴로 준 디졸브, LOD 교차 페이드, 틴트, 모서리 어둠이 걸리고, 빈 꼴은 꼴 없는 것과 차이 1 안이고, 끄면 처음 화면으로 돌아온다. 디졸브와 LOD 는 그림자 깊이에도 걸린다.
// - 3. 그리기 줄: addToDrawQueue 로 담아 getRenderer3D 로 그린 화면이 바로 그린 것과 차이 1 안이고, 화면 공간 바깥선과 그림자 드리우기와 툰 모형이 같이 든다.
// - 4. 재질: LegacyLitMaterial.from 은 재질마다 하나이고 원본을 따라간다. (배열을 제자리에서 바꾼 것까지) apply 를 덮어쓴 재질과 대체 소스는 전용 셰이더의 길로 그린다.
// - 5. 생성 때 짓는 프로그램은 둘이고, 첫 그리기와 미리 짓기 뒤의 그리기는 프로그램을 새로 짓지 않는다.
// - 6. 참조 프로그램(getShaderProgram 들)을 게임이 직접 쓴 렌더러는 그 프로그램으로 그려 1 의 모든 장면이 전용 셰이더와 같고, 유니폼 블록 자리를 바꾼 것이 전용 셰이더의 렌더러와 같게 화면과 그림자에 나온다.
//   재질과 모형에 참조로 넘기기만 한 렌더러와, 렌더러가 스스로 참조 프로그램을 쓴 렌더러(apply 를 덮어쓴 재질)의 다른 모형은 공통 길에 남는다. 꼴을 준 그리기는 늘 공통 길이다. 프로그램 함수를 덮어쓴 파생 렌더러는 그 함수가 불린다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html", ".glb": "model/gltf-binary" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>legacylitmaterial</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
const consoleErrorList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + server.address().port + "/");
	result = await page.evaluate(async () => {
		const vanilla = await import("/import.js");
		const { SkinnedModel, SkinnedModelRenderer, LegacyLitMaterial, LitMaterial, UnlitMaterial, ToonMaterial, ToonDissolveMode, MaterialBase, ShaderLibrary, DrawQueue3D, ScreenOutline, OutlineWidthUnit, PostProcessStack, MeshBuilder, createBoxGeometry, ShadowMap, ShadowAtlas, ShadowFilter, StencilState, StencilOperation, CompareFunction, EnvironmentMap, ProceduralSky, ReflectionProbeGroup, LightProbeGroup, SphericalHarmonics, Lightmap, Matrix4, Vector3 } = vanilla;
		const width = 320;
		const height = 240;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, stencil: true, preserveDrawingBuffer: true });
		gl.getExtension("EXT_color_buffer_float");
		let linkCount = 0;
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			linkCount += 1;
			originalLinkProgram(program);
		};
		const outcome = { sameList: [], features: {}, queue: {}, material: {}, program: {}, reference: {}, errorList: [] };
		const assetPath = "/examples/ancientmountain/assets/";
		const fox = await SkinnedModel.loadFromUrl(gl, assetPath + "fox.glb");
		const mannequin = await SkinnedModel.loadFromUrl(gl, assetPath + "mannequin_female.glb");
		const morphModel = await SkinnedModel.loadFromUrl(gl, "/tests/graphics3d/testdata/skinnedqueue.glb");
		fox.playAnimation("Walk", 0);
		fox.update(0.3);
		mannequin.playAnimation(mannequin.getAnimationNameList()[0], 0);
		mannequin.update(0.4);
		morphModel.update(0);
		const createMatrix = (x, z, angle, scale) => {
			const matrix = Matrix4.createTranslation(x, 0, z);
			matrix.rotateY(angle);
			matrix.scale(scale, scale, scale);
			return matrix;
		};
		const placedList = [[fox, createMatrix(-0.9, 0.6, 0.5, 0.0123)], [mannequin, createMatrix(0.7, -0.2, -0.4, 0.93)], [morphModel, createMatrix(0.1, -1.4, 0.3, 0.37)]];
		const sunDirection = Vector3.create(0.5, 0.8, 0.35).normalize();
		const eyeList = [[2.1, 1.7, 3.6], [-2.7, 1.1, 2.4]];

		const createUniformRenderer = () => new SkinnedModelRenderer(gl, null, null, ShaderLibrary.find("vanilla/lit"));
		const readPixels = () => {
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const compare = (first, second) => {
			let differentCount = 0;
			let maximum = 0;
			for (let index = 0; index < first.length; index += 4) {
				let difference = 0;
				for (let channel = 0; channel < 4; ++channel) {
					difference = Math.max(difference, Math.abs(first[index + channel] - second[index + channel]));
				}
				differentCount += difference > 0 ? 1 : 0;
				maximum = Math.max(maximum, difference);
			}
			return { differentCount, maximum };
		};
		const readState = () => JSON.stringify([gl.VIEWPORT, gl.SCISSOR_BOX, gl.DEPTH_FUNC, gl.DEPTH_WRITEMASK, gl.COLOR_WRITEMASK, gl.CULL_FACE_MODE, gl.FRONT_FACE, gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.STENCIL_FUNC, gl.STENCIL_REF, gl.STENCIL_WRITEMASK, gl.STENCIL_PASS_DEPTH_PASS, gl.ACTIVE_TEXTURE].map((name) => Array.from([gl.getParameter(name)].flat())).concat([gl.BLEND, gl.CULL_FACE, gl.DEPTH_TEST, gl.SCISSOR_TEST, gl.STENCIL_TEST].map((name) => gl.isEnabled(name)), [gl.getParameter(gl.FRAMEBUFFER_BINDING) === null, gl.getParameter(gl.VERTEX_ARRAY_BINDING) === null]));

		// 장면 하나를 그린다. (그림자 깊이는 그 렌더러의 drawDepth 로, 부르는 쪽이 건 상태는 두 렌더러에 같다)
		const drawScene = (renderer, scene, eye, options = null, depthOptions = null) => {
			const origin = scene.origin !== undefined ? scene.origin : null;
			const target = Vector3.create(0, 0.7, 0);
			const viewProjectionMatrix = Matrix4.createPerspective(0.75, width / height, 0.1, 50);
			const relativeEye = [eye[0], eye[1], eye[2]];
			viewProjectionMatrix.multiply(origin === null ? Matrix4.createLookAt(Vector3.create(...eye), target, Vector3.create(0, 1, 0)) : Matrix4.createLookAt(Vector3.create(0, 0, 0), Vector3.create(target.x - eye[0], target.y - eye[1], target.z - eye[2]), Vector3.create(0, 1, 0)));
			const worldOffset = origin;
			const worldEye = origin === null ? relativeEye : [eye[0] + origin[0], eye[1] + origin[1], eye[2] + origin[2]];
			const shadowMap = scene.shadowMap;
			if (scene.beforeDepth !== undefined) {
				scene.beforeDepth();
			}
			if (shadowMap !== undefined) {
				shadowMap.updateLightMatrix(Vector3.create(0, 0.6, 0), sunDirection.clone().multiplyScalar(-1), 4, 0.5, 30);
				shadowMap.beginRender();
				gl.disable(gl.BLEND);
				gl.disable(gl.CULL_FACE);
				placedList.forEach(([model, matrix]) => renderer.drawDepth(model, shadowMap.getLightViewProjectionMatrix().getElements(), matrix.getElements(), null, depthOptions));
				if (scene.hasCharacterShadow) {
					shadowMap.fitCharacterLightMatrix([{ center: [0.7, 0.9, -0.2], radius: 1.1 }], sunDirection.clone().multiplyScalar(-1));
					shadowMap.beginCharacterRender();
					renderer.drawDepth(mannequin, shadowMap.getCharacterLightViewProjectionMatrix().getElements(), placedList[1][1].getElements());
				}
			}
			renderer.setSunDirection(sunDirection.x, sunDirection.y, sunDirection.z);
			renderer.setFogColor(0.62, 0.72, 0.86);
			renderer.setFogRange(3, 9);
			if (scene.setUp !== undefined) {
				scene.setUp(renderer);
			}
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0.2, 0.25, 0.35, 1);
			gl.depthMask(true);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
			gl.enable(gl.DEPTH_TEST);
			gl.depthFunc(gl.LEQUAL);
			if (scene.isDoubleSided === true) {
				gl.disable(gl.CULL_FACE);
			}
			else {
				gl.enable(gl.CULL_FACE);
			}
			renderer.setRenderOrigin(origin === null ? null : worldEye);
			placedList.forEach(([model, matrix]) => {
				if (scene.beforeModel !== undefined) {
					scene.beforeModel(renderer, model);
				}
				renderer.draw(model, viewProjectionMatrix.getElements(), matrix.getElements(), worldEye[0], worldEye[1], worldEye[2], worldOffset, options);
			});
			renderer.setRenderOrigin(null);
			const state = readState();
			gl.disable(gl.CULL_FACE);
			return { pixels: readPixels(), state };
		};
		const compareScene = (name, scene) => {
			const uniformRenderer = createUniformRenderer();
			const commonRenderer = new SkinnedModelRenderer(gl);
			// 참조 프로그램을 직접 쓴 렌더러. (유니폼까지 걸어 본다)
			const touchedRenderer = new SkinnedModelRenderer(gl);
			touchedRenderer.getShaderProgram().useProgram();
			gl.uniform3f(touchedRenderer.getShaderProgram().getUniformLocation("baseColorFactor"), 0.9, 0.1, 0.1);
			let touchedDifferentCount = 0;
			let differentCount = 0;
			let maximum = 0;
			let isStateSame = true;
			let drawnCount = 0;
			for (const eye of eyeList) {
				const first = drawScene(uniformRenderer, scene, eye);
				const second = drawScene(commonRenderer, scene, eye);
				const difference = compare(first.pixels, second.pixels);
				differentCount += difference.differentCount;
				maximum = Math.max(maximum, difference.maximum);
				isStateSame = isStateSame && first.state === second.state;
				touchedDifferentCount += compare(first.pixels, drawScene(touchedRenderer, scene, eye).pixels).differentCount;
				for (let index = 0; index < first.pixels.length; index += 4) {
					drawnCount += first.pixels[index] !== 51 || first.pixels[index + 1] !== 64 || first.pixels[index + 2] !== 89 ? 1 : 0;
				}
			}
			outcome.sameList.push({ name, differentCount, maximum, isStateSame, drawnCount, touchedDifferentCount });
			outcome.errorList.push(gl.getError());
			commonRenderer.destroy();
			touchedRenderer.destroy();
		};

		// 1. 같은 장면.
		const shadowMap = new ShadowMap(gl, 512);
		const setRawShadow = (renderer) => {
			renderer.setShadowMap(shadowMap.getDepthTexture(), shadowMap.getLightViewProjectionMatrix().getElements(), 1 / 512);
			renderer.setShadowStrength(0.85);
		};
		compareScene("그림자 없음", {});
		compareScene("3x3 그림자", { shadowMap, setUp: setRawShadow });
		for (const [name, shadowFilter] of [["hard 그림자", ShadowFilter.hard], ["PCSS 그림자", ShadowFilter.pcss16]]) {
			compareScene(name, { shadowMap, setUp: (renderer) => {
				renderer.setShadowFilter(shadowFilter);
				setRawShadow(renderer);
			} });
		}
		compareScene("끈 그림자", { shadowMap, setUp: (renderer) => {
			setRawShadow(renderer);
			renderer.setShadowEnabled(false);
		} });
		const shadowAtlas = new ShadowAtlas(gl, 512);
		const pointLights = [{ position: [0.2, 1.6, 1.4], color: [1, 0.7, 0.4], intensity: 2.4, range: 5, castsShadow: true }, { position: [-1.4, 2.2, 0.4], color: [0.3, 0.6, 1], intensity: 3, range: 6, direction: [0.5, -1, 0], innerConeAngle: 0.3, outerConeAngle: 0.7 }];
		compareScene("추가 빛과 점광 그림자", { shadowMap, setUp: (renderer) => {
			setRawShadow(renderer);
			const lightEnvironment = renderer.getLightEnvironment();
			lightEnvironment.setFillLight([0.4, -0.2, 0.7], [0.1, 0.12, 0.18]);
			lightEnvironment.setPointLights(pointLights);
			shadowAtlas.updateLights(lightEnvironment.getPointLights());
			shadowAtlas.beginRender();
			for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
				shadowAtlas.beginTile(tileIndex);
				placedList.forEach(([model, matrix]) => renderer.drawDepth(model, shadowAtlas.getTile(tileIndex).viewProjectionMatrix.getElements(), matrix.getElements()));
			}
			lightEnvironment.setShadowAtlas(shadowAtlas, 0.9);
		} });
		const characterShadowMap = new ShadowMap(gl, 512);
		characterShadowMap.setCharacterShadowEnabled(true);
		characterShadowMap.setCharacterResolution(256);
		compareScene("캐릭터 칸", { shadowMap: characterShadowMap, hasCharacterShadow: true, setUp: (renderer) => renderer.setShadow(characterShadowMap, 0.9), beforeModel: (renderer, model) => renderer.setReceivesCharacterShadow(model === mannequin) });
		mannequin.getMaterial(0).setShadowExtinction(2);
		compareScene("그림자 꿰뚫음", { shadowMap: characterShadowMap, hasCharacterShadow: true, setUp: (renderer) => renderer.setShadow(characterShadowMap, 0.9), beforeModel: (renderer, model) => renderer.setReceivesCharacterShadow(model === mannequin) });
		mannequin.getMaterial(0).setShadowExtinction(0);
		const environmentMap = EnvironmentMap.createFromSky(gl, new ProceduralSky(), { resolution: 32 });
		environmentMap.build();
		compareScene("환경맵", { shadowMap, setUp: (renderer) => {
			setRawShadow(renderer);
			renderer.getLightEnvironment().setEnvironmentMap(environmentMap);
		} });
		const reflectionProbes = new ReflectionProbeGroup(gl, { resolution: 16 });
		reflectionProbes.setProbeFaces(reflectionProbes.addProbe({ position: [0, 1, 0], minimum: [-1.5, 0, -1.5], maximum: [1.5, 2, 1.5], blendDistance: 0.4 }), [[4, 1, 1], [1, 4, 1], [1, 1, 4], [3, 3, 0], [0, 3, 3], [3, 0, 3]].map((color) => new Float32Array([...color, 1])), 1);
		const lightProbes = new LightProbeGroup({ minimum: [-2, 0, -2], maximum: [2, 2, 2], spacing: 2 });
		for (let index = 0; index < lightProbes.getProbeCount(); ++index) {
			lightProbes.setProbeHarmonics(index, SphericalHarmonics.createFromFunction((direction) => [0.4 + 0.1 * index % 3 * 0.1 + 0.2 * direction[1], 0.4, 0.5 - 0.02 * index]));
		}
		compareScene("프로브", { shadowMap, setUp: (renderer) => {
			setRawShadow(renderer);
			renderer.getLightEnvironment().setEnvironmentMap(environmentMap);
			renderer.getLightEnvironment().setReflectionProbes(reflectionProbes);
			renderer.getLightEnvironment().setLightProbes(lightProbes);
		} });
		const lightmap = Lightmap.createFromPixels(gl, 2, 2, new Float32Array([0.3, 0.4, 0.5, 1, 0.8, 0.6, 0.4, 1, 0.2, 0.7, 0.3, 1, 0.5, 0.5, 0.9, 1]));
		compareScene("라이트맵", { shadowMap, setUp: (renderer) => {
			setRawShadow(renderer);
			renderer.getLightEnvironment().setLightmaps([lightmap]);
			renderer.setLightmap(0, [0.5, 0.5, 0.25, 0.25]);
		} });
		compareScene("카메라 상대", { origin: [100000, 0, -250000] });
		// 모프: 표정을 움직인 모형.
		morphModel.getDrawableList().forEach((drawable) => {
			if (drawable.morphWeights !== undefined && drawable.morphWeights !== null) {
				drawable.morphWeights.fill(0.6);
			}
		});
		compareScene("모프", { shadowMap, setUp: setRawShadow });
		// 재질: 차례, 스텐실, 깊이 비교, 깊이 쓰기, 값으로 지은 것, 오파시티 맵으로 버리는 것, 비운 자리가 있는 옛 생성자.
		const pattern = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, pattern);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255, 40, 200, 90, 120, 90, 60, 220, 0, 255, 180, 20, 255]));
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		const savedMaterialList = [0, 1].map((index) => morphModel.getMaterial(index));
		const cutout = new LitMaterial({ baseColorFactor: [0.9, 0.5, 0.3], roughnessFactor: 0.4, baseColorTexture: pattern });
		cutout.setTexture("opacityTexture", 8, pattern);
		cutout.setUseAlphaCutout(true);
		cutout.setStencilState(new StencilState({ reference: 3, compare: CompareFunction.always, passOperation: StencilOperation.replace }));
		const late = new LitMaterial({ baseColorFactor: [0.2, 0.5, 0.9], metallicFactor: 0.6, roughnessFactor: 0.3, emissiveFactor: [0.05, 0, 0.1] });
		late.setRenderQueue(1900);
		late.setDepthWrite(false);
		late.setDepthCompare(CompareFunction.less);
		morphModel.setMaterial(0, cutout);
		morphModel.setMaterial(1, late);
		compareScene("재질의 상태", { shadowMap, setUp: setRawShadow });
		const unbound = new LitMaterial(gl, null);
		unbound.setBaseColorFactor([0.7, 0.8, 0.2]);
		unbound.setBaseColorTexture(pattern);
		morphModel.setMaterial(0, unbound);
		compareScene("비운 자리", { shadowMap, setUp: setRawShadow });
		savedMaterialList.forEach((material, index) => morphModel.setMaterial(index, material));
		// 전용 셰이더의 길이 읽지 않는 재질 값: 정해 두어도 화면과 그림자가 그대로다.
		const modelList = placedList.map(([model]) => model);
		const originalMaterialTable = modelList.map((model) => model.getDrawableList().map((drawable, index) => model.getMaterial(index)));
		const ignoredValueTable = {
			castsShadow: (material) => material.setCastsShadow(false),
			receivesShadow: (material) => material.setReceivesShadow(false),
			receivesIndirect: (material) => material.setReceivesIndirect(false),
			receivesFog: (material) => material.setReceivesFog(false),
			cullMode: (material) => material.setCullMode("front"),
			depthTest: (material) => material.setDepthTest(false),
			alphaCutoff: (material) => material.setAlphaCutoff(0.9),
			blendMode: (material) => {
				material.setBlendMode("alpha");
				material.setOpacity(0.5);
			}
		};
		for (const [name, applyValue] of Object.entries(ignoredValueTable)) {
			modelList.forEach((model, modelIndex) => originalMaterialTable[modelIndex].forEach((material, index) => {
				const changedMaterial = material.createInstance();
				applyValue(changedMaterial);
				model.setMaterial(index, changedMaterial);
			}));
			compareScene("읽지 않는 값 " + name, { shadowMap, setUp: setRawShadow });
		}
		const restoreMaterials = () => modelList.forEach((model, modelIndex) => originalMaterialTable[modelIndex].forEach((material, index) => model.setMaterial(index, material)));
		restoreMaterials();
		// drawDepth 는 재질이 무엇이든 드로어블을 모두 드리운다. (그림자 깊이만 드리우지 않는 Unlit 재질로 그리고 몸은 원래 재질로 그린다)
		const quietMaterial = new UnlitMaterial({ name: "quiet" });
		quietMaterial.setCastsShadow(false);
		compareScene("드리우지 않는 Unlit 재질의 깊이", { shadowMap, beforeDepth: () => {
			modelList.forEach((model, modelIndex) => originalMaterialTable[modelIndex].forEach((material, index) => model.setMaterial(index, quietMaterial)));
		}, setUp: (renderer) => {
			restoreMaterials();
			setRawShadow(renderer);
		} });

		// 2. 꼴로 켜는 공통 기능.
		const featureRenderer = new SkinnedModelRenderer(gl);
		const shadowScene = { shadowMap, setUp: setRawShadow };
		const eye = eyeList[0];
		const base = drawScene(featureRenderer, shadowScene, eye).pixels;
		const countCovered = (pixels) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				count += pixels[index] !== 51 || pixels[index + 1] !== 64 || pixels[index + 2] !== 89 ? 1 : 0;
			}
			return count;
		};
		const features = outcome.features;
		features.baseCount = countCovered(base);
		features.empty = compare(base, drawScene(featureRenderer, shadowScene, eye, {}).pixels);
		const dissolveOptions = { dissolveMode: ToonDissolveMode.position, dissolveAmount: 0.5 };
		const dissolved = drawScene(featureRenderer, shadowScene, eye, dissolveOptions).pixels;
		features.dissolvedCount = countCovered(dissolved);
		features.goneCount = countCovered(drawScene(featureRenderer, shadowScene, eye, { dissolveMode: ToonDissolveMode.position, dissolveAmount: 1 }).pixels);
		// 그림자에도 녹은 자리가 비는지: 모형 셋의 그림자가 서로에게 지는 화면이 달라진다.
		features.depthDissolve = compare(base, drawScene(featureRenderer, shadowScene, eye, null, { dissolveMode: ToonDissolveMode.position, dissolveAmount: 1 }).pixels).differentCount;
		features.lodCount = countCovered(drawScene(featureRenderer, shadowScene, eye, { lodFade: 0.5 }).pixels);
		const readAverage = (pixels) => [0, 1, 2].map((channel) => {
			let sum = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				sum += pixels[index + channel];
			}
			return sum / (pixels.length / 4);
		});
		features.baseAverage = readAverage(base);
		features.tintAverage = readAverage(drawScene(featureRenderer, shadowScene, eye, { tintColor: [1, 0.2, 0.2, 1] }).pixels);
		// 모서리 어둠: 드로어블을 선의 판에 그려 셈한 텍스처를 걸고 바로 그린다.
		const occlusionStack = new PostProcessStack(gl, width, height, { depthBits: 24 });
		occlusionStack.setAmbientOcclusion(true);
		const occlusionView = Matrix4.createLookAt(Vector3.create(...eye), Vector3.create(0, 0.7, 0), Vector3.create(0, 1, 0));
		const occlusionProjection = Matrix4.createPerspective(0.75, width / height, 0.1, 50);
		const prepass = occlusionStack.getAmbientOcclusionPrepass();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, width, height);
		prepass.beginLineIds(occlusionView, occlusionProjection);
		placedList.forEach(([model, matrix], index) => model.getDrawableList().forEach((drawable) => prepass.drawMesh(drawable.mesh, matrix, index + 1, { jointMatrices: model.getSkinList()[drawable.skinIndex].jointMatrixArray, material: drawable.material })));
		prepass.endLineIds();
		featureRenderer.setAmbientOcclusionTexture(occlusionStack.drawAmbientOcclusion(prepass.getLineTarget(), occlusionView, occlusionProjection), 0.5);
		const occluded = drawScene(featureRenderer, shadowScene, eye).pixels;
		featureRenderer.setAmbientOcclusionTexture(null);
		features.occlusion = { darkerCount: 0, brighterCount: 0 };
		for (let index = 0; index < base.length; index += 4) {
			const difference = occluded[index + 1] - base[index + 1];
			features.occlusion.darkerCount += difference < -3 ? 1 : 0;
			features.occlusion.brighterCount += difference > 1 ? 1 : 0;
		}
		features.after = compare(base, drawScene(featureRenderer, shadowScene, eye).pixels);
		const materialOptions = { material: new UnlitMaterial({ baseColorFactor: [1, 0, 0] }) };
		const unlitPixels = drawScene(featureRenderer, {}, eye, materialOptions).pixels;
		features.unlitRed = unlitPixels.some((value, index) => index % 4 === 0 && value > 200 && unlitPixels[index + 1] < 120);
		outcome.errorList.push(gl.getError());

		// 3. 그리기 줄. (바로 그린 것과 견주고, 바깥선과 툰 모형을 더한다)
		const queueRenderer = new SkinnedModelRenderer(gl);
		const viewMatrix = Matrix4.createLookAt(Vector3.create(...eye), Vector3.create(0, 0.7, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.75, width / height, 0.1, 50);
		const direct = drawScene(queueRenderer, { ...shadowScene, isDoubleSided: true }, eye).pixels; // 줄의 옛 겉모습은 양면이다.
		const drawQueue = (screenOutline, addMore) => {
			const queue = new DrawQueue3D();
			const isAdded = placedList.every(([model, matrix]) => queueRenderer.addToDrawQueue(queue, model, matrix));
			if (addMore !== null) {
				addMore(queue);
			}
			queue.setScreenOutline(screenOutline);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0.2, 0.25, 0.35, 1);
			gl.depthMask(true);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
			queue.drawWithMatrices(queueRenderer.getRenderer3D(), viewMatrix, projectionMatrix);
			return { isAdded, pixels: readPixels() };
		};
		const queued = drawQueue(null, null);
		outcome.queue.isAdded = queued.isAdded;
		outcome.queue.versusDirect = compare(direct, queued.pixels);
		const screenOutline = new ScreenOutline(gl);
		screenOutline.setWidth(2, OutlineWidthUnit.pixel);
		screenOutline.setColor([1, 0, 1, 1]);
		const outlined = drawQueue(screenOutline, null).pixels;
		const countMagenta = (pixels) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				count += pixels[index] > 200 && pixels[index + 1] < 60 && pixels[index + 2] > 200 ? 1 : 0;
			}
			return count;
		};
		outcome.queue.outlineCounts = [countMagenta(queued.pixels), countMagenta(outlined)];
		const commonRenderer = queueRenderer.getRenderer3D();
		const boxBuilder = new MeshBuilder();
		boxBuilder.addPart(createBoxGeometry(6, 0.1, 6), Matrix4.createTranslation(0, -0.05, 0), "#c0b0a0", { hasOutline: false });
		const floorMesh = commonRenderer.createMesh(boxBuilder.readArrays());
		const addToonFloor = (queue) => queue.addMesh(floorMesh, Matrix4.createIdentity(), { castsShadow: false });
		// 툰 바닥에 옛 겉모습 모형의 그림자가 지는지.
		const readFloor = (hasCaster) => {
			const queue = new DrawQueue3D();
			if (hasCaster) {
				placedList.forEach(([model, matrix]) => queueRenderer.addToDrawQueue(queue, model, matrix));
			}
			addToonFloor(queue);
			queue.drawShadows(commonRenderer, shadowMap);
			return drawQueue(null, addToonFloor).pixels;
		};
		queueRenderer.setShadow(shadowMap, 0.9);
		outcome.queue.floorShadow = compare(readFloor(false), readFloor(true)).differentCount;
		outcome.errorList.push(gl.getError());

		// 4. 재질.
		const source = new LitMaterial({ name: "source", baseColorFactor: [0.5, 0.6, 0.7] });
		const following = LegacyLitMaterial.from(source);
		const firstVersion = following.getVersion();
		const isSameVersion = following.getVersion() === firstVersion;
		source.getBaseColorFactor()[0] = 0.9;
		const secondVersion = following.getVersion();
		source.setRoughnessFactor(0.2);
		const instance = following.createInstance();
		instance.getSourceMaterial().setBaseColorFactor([0, 0, 0]);
		const valued = new LegacyLitMaterial({ baseColorFactor: [0.1, 0.2, 0.3], opacity: 0.5 });
		outcome.material = {
			isSame: LegacyLitMaterial.from(source) === following && LegacyLitMaterial.from(following) === following,
			isMaterial: following instanceof LitMaterial && following instanceof MaterialBase,
			shaderName: following.getShader().getName(),
			versionList: [isSameVersion, secondVersion > firstVersion, following.getVersion() > secondVersion],
			values: [following.getBaseColorFactor()[0], following.getRoughnessFactor(), instance.getBaseColorFactor()[0]],
			valuedCopy: [valued.createInstance().getOpacity(), valued.createInstance().getBaseColorFactor()[2], valued.createInstance() instanceof LegacyLitMaterial, valued.getSourceMaterial()],
		};
		// apply 를 덮어쓴 재질은 유니폼을 거는 길로 그린다.
		class CountingMaterial extends LitMaterial {
			applyCount = 0;
			apply(shaderProgram) {
				this.applyCount += 1;
				super.apply(shaderProgram);
			}
		}
		const counting = new CountingMaterial({ baseColorFactor: [0.4, 0.9, 0.4] });
		morphModel.setMaterial(0, counting);
		const overriddenRenderer = new SkinnedModelRenderer(gl);
		const overriddenPixels = drawScene(overriddenRenderer, shadowScene, eye).pixels;
		const uniformPixels = drawScene(createUniformRenderer(), shadowScene, eye).pixels;
		outcome.material.applyCount = counting.applyCount;
		outcome.material.overridden = compare(overriddenPixels, uniformPixels);
		outcome.material.isOverriddenQueued = overriddenRenderer.addToDrawQueue(new DrawQueue3D(), morphModel, Matrix4.createIdentity());
		morphModel.setMaterial(0, savedMaterialList[0]);
		const sourceRenderer = createUniformRenderer();
		outcome.material.uniformRenderer = [sourceRenderer.getRenderer3D(), sourceRenderer.addToDrawQueue(new DrawQueue3D(), fox, Matrix4.createIdentity())];
		// 툰 재질을 쥔 드로어블은 그 셰이딩 모형으로.
		morphModel.setMaterial(0, new ToonMaterial({ name: "toon" }));
		const readFirstUnitTexture = () => {
			gl.activeTexture(gl.TEXTURE0);
			return gl.getParameter(gl.TEXTURE_BINDING_2D);
		};
		const firstUnitTexture = gl.createTexture();
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, firstUnitTexture);
		const toonPixels = drawScene(new SkinnedModelRenderer(gl), {}, eye).pixels;
		outcome.material.isFirstUnitKept = readFirstUnitTexture() === firstUnitTexture;
		gl.bindTexture(gl.TEXTURE_2D, null);
		outcome.material.toonCount = compare(toonPixels, drawScene(new SkinnedModelRenderer(gl), {}, eye).pixels).differentCount;
		morphModel.setMaterial(0, savedMaterialList[0]);
		outcome.errorList.push(gl.getError());

		// 5. 프로그램.
		linkCount = 0;
		const programRenderer = new SkinnedModelRenderer(gl);
		outcome.program.constructorCount = linkCount;
		linkCount = 0;
		drawScene(programRenderer, shadowScene, eye);
		outcome.program.firstDrawCount = linkCount;
		linkCount = 0;
		programRenderer.setShadowFilter(ShadowFilter.hard);
		programRenderer.getLightEnvironment().setPointLights(pointLights);
		const prewarm = programRenderer.prewarm([ShadowFilter.pcss16]);
		outcome.program.unitCount = prewarm.getTotalCount();
		await prewarm.wait();
		outcome.program.prewarmCount = linkCount;
		linkCount = 0;
		drawScene(programRenderer, shadowScene, eye);
		programRenderer.setShadowFilter(ShadowFilter.pcss16);
		drawScene(programRenderer, shadowScene, eye);
		outcome.program.warmedCount = linkCount;
		linkCount = 0;
		outcome.program.shaderName = programRenderer.getShader().getName();
		const referenceProgram = programRenderer.getShaderProgram();
		outcome.program.referenceCount = linkCount;
		referenceProgram.getUniformLocation("sunRadiance");
		outcome.program.usedReferenceCount = linkCount;
		outcome.errorList.push(gl.getError());

		// 6. 참조 프로그램의 쓰임.
		const reference = outcome.reference;
		const originalUseProgram = gl.useProgram.bind(gl);
		// 부르는 동안 쓴 프로그램들.
		const readUsedPrograms = (callback) => {
			const usedProgramSet = new Set();
			originalUseProgram(null);
			gl.useProgram = (program) => {
				usedProgramSet.add(program);
				originalUseProgram(program);
			};
			callback();
			gl.useProgram = originalUseProgram;
			return usedProgramSet;
		};
		// 렌더러가 참조 프로그램으로 그렸는지. (프로그램 객체는 그린 뒤에 받는다, 받는 것이 쓰는 것이다)
		const readIsReferenceUsed = (renderer, options = null) => {
			const usedProgramSet = readUsedPrograms(() => drawScene(renderer, shadowScene, eye, options, options));
			return [usedProgramSet.has(renderer.getShaderProgram().getProgram()), usedProgramSet.has(renderer.getDepthShaderProgram().getProgram())];
		};
		const passedRenderer = new SkinnedModelRenderer(gl);
		const passedMaterial = new LitMaterial(gl, passedRenderer.getShaderProgram());
		const passedModel = await SkinnedModel.loadFromUrl(gl, assetPath + "fox.glb", passedRenderer);
		passedModel.update(0);
		linkCount = 0;
		reference.isPassedKept = passedMaterial.getShaderProgram() === passedRenderer.getShaderProgram() && passedModel.getShaderProgram() === passedRenderer.getActiveShaderProgram();
		reference.passed = readIsReferenceUsed(passedRenderer);
		const readTouched = (touch, options = null) => {
			const renderer = new SkinnedModelRenderer(gl);
			touch(renderer);
			return readIsReferenceUsed(renderer, options);
		};
		reference.touchedList = [
			readTouched((renderer) => renderer.getShaderProgram().useProgram()),
			readTouched((renderer) => renderer.getShaderProgram().getUniformLocation("fogColor")),
			readTouched((renderer) => renderer.getActiveShaderProgram().getProgram()),
			readTouched((renderer) => renderer.getDepthShaderProgram().getProgram()),
		];
		reference.withOptions = readTouched((renderer) => renderer.getShaderProgram().useProgram(), dissolveOptions);
		const touchedFeatureRenderer = new SkinnedModelRenderer(gl);
		touchedFeatureRenderer.getShaderProgram().useProgram();
		reference.optionsDifference = compare(dissolved, drawScene(touchedFeatureRenderer, shadowScene, eye, dissolveOptions).pixels).differentCount;
		// 유니폼을 스스로 거는 재질의 모형은 렌더러가 스스로 참조 프로그램을 쓴다. 그 재질을 뺀 뒤의 그리기는 공통 길이다.
		morphModel.setMaterial(0, counting);
		const ownUseRenderer = new SkinnedModelRenderer(gl);
		drawScene(ownUseRenderer, shadowScene, eye);
		morphModel.setMaterial(0, savedMaterialList[0]);
		reference.ownUse = readIsReferenceUsed(ownUseRenderer);
		// 유니폼 블록 자리: 뼈 행렬 블록을 게임의 버퍼로 돌린다. (몸만, 그림자 깊이만)
		const jointElements = new Float32Array(16 * 96);
		for (let joint = 0; joint < 96; ++joint) {
			jointElements.set([0.6, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, 0.6, 0, 0, 0.3, 0, 1], joint * 16);
		}
		const jointBuffer = gl.createBuffer();
		gl.bindBuffer(gl.UNIFORM_BUFFER, jointBuffer);
		gl.bufferData(gl.UNIFORM_BUFFER, jointElements, gl.STATIC_DRAW);
		gl.bindBufferBase(gl.UNIFORM_BUFFER, 11, jointBuffer);
		reference.blockList = [(renderer) => renderer.getShaderProgram(), (renderer) => renderer.getDepthShaderProgram()].map((readProgram) => {
			const [uniformBlockPixels, commonBlockPixels] = [createUniformRenderer(), new SkinnedModelRenderer(gl)].map((renderer) => {
				const programObject = readProgram(renderer).getProgram();
				gl.uniformBlockBinding(programObject, gl.getUniformBlockIndex(programObject, "JointBlock"), 11);
				return drawScene(renderer, shadowScene, eye).pixels;
			});
			return { changed: compare(base, uniformBlockPixels).differentCount, different: compare(uniformBlockPixels, commonBlockPixels).differentCount };
		});
		gl.bindBufferBase(gl.UNIFORM_BUFFER, 11, null);
		gl.deleteBuffer(jointBuffer);
		// 프로그램 함수를 덮어쓴 파생 렌더러.
		let activeCallCount = 0;
		let depthCallCount = 0;
		class ActiveProgramRenderer extends SkinnedModelRenderer {
			getActiveShaderProgram() {
				activeCallCount += 1;
				return super.getActiveShaderProgram();
			}
		}
		class DepthProgramRenderer extends SkinnedModelRenderer {
			getDepthShaderProgram() {
				depthCallCount += 1;
				return super.getDepthShaderProgram();
			}
		}
		reference.derivedDifferenceList = [ActiveProgramRenderer, DepthProgramRenderer].map((rendererClass) => compare(base, drawScene(new rendererClass(gl), shadowScene, eye).pixels).differentCount);
		reference.derivedCallCounts = [activeCallCount, depthCallCount];
		// 직접 쓴 렌더러의 미리 짓기는 참조 프로그램의 변형을 짓는다.
		const touchedPrewarmRenderer = new SkinnedModelRenderer(gl);
		touchedPrewarmRenderer.getShaderProgram().useProgram();
		touchedPrewarmRenderer.getDepthShaderProgram().useProgram();
		touchedPrewarmRenderer.setShadowFilter(ShadowFilter.hard);
		await touchedPrewarmRenderer.prewarm([ShadowFilter.pcss16]).wait();
		linkCount = 0;
		drawScene(touchedPrewarmRenderer, shadowScene, eye);
		touchedPrewarmRenderer.setShadowFilter(ShadowFilter.pcss16);
		drawScene(touchedPrewarmRenderer, shadowScene, eye);
		reference.warmedCount = linkCount;
		outcome.errorList.push(gl.getError());
		return outcome;
	});
}
finally {
	await browser.close();
	server.close();
}

for (const scene of result.sameList) {
	console.log("  " + scene.name + ": 다른 화소 " + scene.differentCount + ", 가장 큰 차이 " + scene.maximum + ", 그린 화소 " + scene.drawnCount + ", 참조 프로그램을 쓴 렌더러 " + scene.touchedDifferentCount);
}
console.log("  꼴: " + JSON.stringify(result.features));
console.log("  참조 프로그램: " + JSON.stringify(result.reference));
console.log("  줄: " + JSON.stringify(result.queue) + ", 재질: " + JSON.stringify(result.material) + ", 프로그램: " + JSON.stringify(result.program));
checkEqual(consoleErrorList.length, 0, "콘솔 오류 없음 " + consoleErrorList.join(" | "));
check(result.errorList.every((error) => error === 0), "GL 오류 없음 " + result.errorList.join(","));
checkEqual(result.sameList.length, 24, "견준 장면 수");
for (const scene of result.sameList) {
	check(scene.drawnCount > 8000, scene.name + ": 모형이 그려짐 (" + scene.drawnCount + ")");
	// 두 프로그램의 셈이 같아도 묶는 꼴은 GPU 컴파일러가 정한다. 맥에서는 바이트까지 같고, 다른 기계는 끝자리와 윤곽의 화소 몇을 봐준다.
	check(process.platform === "darwin" ? scene.differentCount === 0 : scene.differentCount <= scene.drawnCount * 0.002, scene.name + ": 전용 셰이더와 같은 화면 (다른 화소 " + scene.differentCount + ", 가장 큰 차이 " + scene.maximum + ")");
	check(scene.isStateSame, scene.name + ": 그린 뒤의 GL 상태가 같음");
	checkEqual(scene.touchedDifferentCount, 0, scene.name + ": 참조 프로그램을 쓴 렌더러의 화면");
}
const features = result.features;
check(features.empty.maximum <= 1, "빈 꼴은 꼴 없는 것과 차이 1 안 (" + features.empty.maximum + ")");
check(features.dissolvedCount < features.baseCount * 0.9 && features.dissolvedCount > features.baseCount * 0.1, "디졸브가 모형의 한쪽을 녹임 (" + features.dissolvedCount + " / " + features.baseCount + ")");
checkEqual(features.goneCount, 0, "디졸브 1 은 모두 녹음");
check(features.depthDissolve > 50, "디졸브한 그림자는 지지 않음 (" + features.depthDissolve + ")");
check(Math.abs(features.lodCount - features.baseCount * 0.5) < features.baseCount * 0.08, "LOD 교차 페이드 0.5 는 화소 절반 (" + features.lodCount + " / " + features.baseCount + ")");
check(features.tintAverage[1] < features.baseAverage[1] - 1 && features.tintAverage[2] < features.baseAverage[2] - 1, "틴트가 초록과 파랑을 줄임");
check(features.occlusion.darkerCount > 200 && features.occlusion.brighterCount === 0, "모서리 어둠이 구석을 어둡게 함 (" + features.occlusion.darkerCount + ", 밝아진 화소 " + features.occlusion.brighterCount + ")");
checkEqual(features.after.differentCount, 0, "꼴과 모서리 어둠을 빼면 처음 화면");
check(features.unlitRed, "꼴로 준 Unlit 재질의 셰이딩 모형으로 그림");
check(result.queue.isAdded, "그리기 줄에 담김");
check(result.queue.versusDirect.maximum <= 1, "줄로 그린 것과 바로 그린 것의 차이 1 안 (" + result.queue.versusDirect.maximum + ", 다른 화소 " + result.queue.versusDirect.differentCount + ")");
check(result.queue.outlineCounts[0] === 0 && result.queue.outlineCounts[1] > 300, "화면 공간 바깥선 (" + result.queue.outlineCounts.join(", ") + ")");
check(result.queue.floorShadow > 300, "툰 바닥에 그림자를 드리움 (" + result.queue.floorShadow + ")");
const material = result.material;
check(material.isSame && material.isMaterial, "from 은 재질마다 하나");
checkEqual(material.shaderName, "vanilla/legacyLit", "셰이더");
check(material.versionList.every((value) => value), "원본이 바뀌면 바뀜 차례 번호가 오름 " + material.versionList.join(","));
check(material.values[0] === 0.9 && material.values[1] === 0.2 && material.values[2] === 0, "원본을 따라감 " + material.values.join(","));
check(material.valuedCopy[0] === 0.5 && material.valuedCopy[1] === 0.3 && material.valuedCopy[2] && material.valuedCopy[3] === null, "값으로 지은 재질의 사본");
check(material.applyCount > 0, "apply 를 덮어쓴 재질의 apply 가 불림");
checkEqual(material.overridden.differentCount, 0, "apply 를 덮어쓴 재질의 화면");
check(!material.isOverriddenQueued && material.uniformRenderer[0] === null && !material.uniformRenderer[1], "유니폼을 거는 길은 줄에 담기지 않음");
check(material.isFirstUnitKept, "툰 재질을 그린 뒤 유닛 0 의 텍스처가 그대로 (비교 깊이가 남으면 전용 깊이 프로그램이 거부된다)");
checkEqual(material.toonCount, 0, "툰 재질을 쥔 드로어블이 되풀이해 같게 그려짐");
const program = result.program;
checkEqual(program.constructorCount, 2, "생성 때 짓는 프로그램");
checkEqual(program.firstDrawCount, 0, "첫 그리기가 짓는 프로그램");
checkEqual(program.unitCount, 2, "미리 짓기 칸");
check(program.prewarmCount >= 2, "미리 짓기가 지은 프로그램 (" + program.prewarmCount + ")");
checkEqual(program.warmedCount, 0, "미리 지은 뒤 그리기가 짓는 프로그램");
checkEqual(program.shaderName, "vanilla/lit", "참조 셰이더");
check(program.referenceCount === 0 && program.usedReferenceCount === 1, "참조 프로그램은 쓸 때 지음 (" + program.referenceCount + ", " + program.usedReferenceCount + ")");
const reference = result.reference;
check(reference.isPassedKept && !reference.passed[0] && !reference.passed[1], "참조로 넘기기만 한 렌더러는 공통 길 " + reference.passed.join(","));
check(reference.touchedList.every(([isBodyUsed, isDepthUsed]) => isBodyUsed && isDepthUsed), "참조 프로그램을 쓴 렌더러는 그 프로그램으로 그림 " + JSON.stringify(reference.touchedList));
check(!reference.withOptions[0] && !reference.withOptions[1], "꼴을 준 그리기는 공통 길 " + reference.withOptions.join(","));
checkEqual(reference.optionsDifference, 0, "참조 프로그램을 쓴 렌더러의 디졸브");
check(!reference.ownUse[0] && !reference.ownUse[1], "렌더러가 스스로 쓴 것은 쓰임에 들지 않음 " + reference.ownUse.join(","));
for (const [index, block] of reference.blockList.entries()) {
	check(block.changed > 200 && block.different === 0, (index === 0 ? "몸" : "그림자 깊이") + "의 유니폼 블록 자리가 전용 셰이더와 같게 나옴 " + JSON.stringify(block));
}
check(reference.derivedCallCounts.every((count) => count > 0), "덮어쓴 프로그램 함수가 불림 " + reference.derivedCallCounts.join(","));
check(reference.derivedDifferenceList.every((count) => count === 0), "프로그램 함수를 덮어쓴 렌더러의 화면 " + reference.derivedDifferenceList.join(","));
checkEqual(reference.warmedCount, 0, "직접 쓴 렌더러가 미리 지은 뒤 그리기가 짓는 프로그램");
finish("legacylitmaterialchrome");

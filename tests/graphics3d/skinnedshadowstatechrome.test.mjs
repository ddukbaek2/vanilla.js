//==============================================================================
// 스킨 모형 렌더러(SkinnedModelRenderer, HumanSkinRenderer)의 캐릭터 그림자 칸, 그림자 꿰뚫음, 재질의 렌더 상태 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/skinnedshadowstatechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 320 x 240 판에 그린다. (직교, 월드 1 이 80 화소, 스킨 모형은 코드로 지은 GLB 의 네모 판들)
//   스킨 PBR 은 바탕빛을 끈 해 하나라 화소가 해를 받는 몫에 비례하고, 사람 피부는 확산 조도 판(출력 0)을 읽는다. 그림자는 45 도로 비껴 오른쪽으로 0.6 옮겨 진다.
// - 칸을 켜지 않은 판: setShadow 로 준 화면이 setShadowMap 으로 준 화면과 같고, 캐릭터 칸 받기를 켜도 그대로다.
// - 칸을 켠 판: 장면 칸의 그림자가 칸을 켜지 않은 판과 같은 자리에 나온다. (거르기 셋 x 두 렌더러, 대체 조각 소스와 옛 꼭짓점 꼴의 정점 소스도)
// - 캐릭터 칸에만 드리운 것은 setReceivesCharacterShadow(true) 로 그린 모형에만 나온다. 두 칸이 겹친 곳은 한 번만 어둡다. 칸 경계에서 옆 칸을 읽지 않는다.
// - 그림자 꿰뚫음(LitMaterial.setShadowExtinction): 벽이 받는 몫이 exp(-k x 가린 것까지의 거리) 와 맞다. (스킨 PBR, 사람 피부, 메시 꼴 Lit) 아주 큰 k 는 보통 그림자와 같다.
// - 재질의 스텐실, 깊이 비교, 깊이 쓰기 끔, 그리기 차례 값: 스텐실로 가른 화소 수가 손셈과 같다. 그린 뒤 GL 상태가 앞과 같다. 처음 값인 재질은 상태를 거는 GL 부름이 없다. 스텐실이 없는 판이면 한 번 알린다.
// - 그리기 줄: addShadowCaster 로 드리운 스킨 모형이 툰 땅에 그림자를 만들고, 바뀔 때만 그리는 판에서도 매 프레임 그린 것과 같다. 줄 안의 단계 콜백에서 그린 스킨 모형이 툰이 쓴 스텐실로 갈린다.
// - 카메라 상대(setRenderOrigin)의 화면이 같다. GL 오류가 없다. 탐침 값(끝에 찍는 줄)은 러스트 판 tests/skinnedshadowstate.rs 와 같은 장면이다.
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

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>skinnedshadowstate</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
let result = null;
const consoleErrorList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("favicon") && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { SkinnedModel, SkinnedModelRenderer, HumanSkinRenderer, LitMaterial, ToonRenderer, ToonMaterial, DrawQueue3D, DrawStage3D, MeshBuilder, ShadowAtlas, ShadowMap, ShadowFilter, ShadowUpdateMode, StencilState, StencilOperation, CompareFunction, ShaderLibrary, Matrix4, Vector3, JOINT_BLOCK_GLSL, MORPH_GLSL } = await import("/import.js");
		const width = 320;
		const height = 240;
		const identity = Matrix4.createIdentity();
		const identityElements = identity.getElements();
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20);
		const viewProjectionMatrix = projectionMatrix.clone();
		viewProjectionMatrix.multiply(viewMatrix);
		const viewProjectionElements = viewProjectionMatrix.getElements();
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const outcome = {};

		// 그릴 판. (색 판 수, 깊이와 스텐실)
		const createTarget = (colorCount, depthFormat, depthAttachment) => {
			const framebuffer = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			const bufferList = [];
			for (let index = 0; index < colorCount; ++index) {
				const renderbuffer = gl.createRenderbuffer();
				gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
				gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
				gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + index, gl.RENDERBUFFER, renderbuffer);
				bufferList.push(gl.COLOR_ATTACHMENT0 + index);
			}
			const depthbuffer = gl.createRenderbuffer();
			gl.bindRenderbuffer(gl.RENDERBUFFER, depthbuffer);
			gl.renderbufferStorage(gl.RENDERBUFFER, depthFormat, width, height);
			gl.framebufferRenderbuffer(gl.FRAMEBUFFER, depthAttachment, gl.RENDERBUFFER, depthbuffer);
			gl.drawBuffers(bufferList);
			return framebuffer;
		};
		const colorTarget = createTarget(1, gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT);
		const skinTarget = createTarget(4, gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT);
		const plainDepthTarget = createTarget(1, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);

		// +z 를 보는 네모 판들의 GLB. (판마다 프리미티브 하나라 드로어블 하나, [왼쪽, 아래, 오른쪽, 위, z])
		const buildPlateGlb = (plateList) => {
			const plateByteLength = 48 + 48 + 12;
			const binary = new ArrayBuffer(plateByteLength * plateList.length);
			const json = { asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [] }], accessors: [], bufferViews: [], buffers: [{ byteLength: binary.byteLength }] };
			plateList.forEach(([left, bottom, right, top, z], index) => {
				const offset = plateByteLength * index;
				new Float32Array(binary, offset, 12).set([left, bottom, z, right, bottom, z, right, top, z, left, top, z]);
				new Float32Array(binary, offset + 48, 12).set([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
				new Uint16Array(binary, offset + 96, 6).set([0, 1, 2, 0, 2, 3]);
				json.meshes[0].primitives.push({ attributes: { POSITION: index * 3, NORMAL: index * 3 + 1 }, indices: index * 3 + 2 });
				json.accessors.push({ bufferView: index * 3, componentType: 5126, count: 4, type: "VEC3", min: [left, bottom, z], max: [right, top, z] }, { bufferView: index * 3 + 1, componentType: 5126, count: 4, type: "VEC3" }, { bufferView: index * 3 + 2, componentType: 5123, count: 6, type: "SCALAR" });
				json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: 48 }, { buffer: 0, byteOffset: offset + 48, byteLength: 48 }, { buffer: 0, byteOffset: offset + 96, byteLength: 12 });
			});
			let jsonText = JSON.stringify(json);
			while (jsonText.length % 4 !== 0) {
				jsonText += " ";
			}
			const jsonBytes = new TextEncoder().encode(jsonText);
			const glb = new ArrayBuffer(28 + jsonBytes.length + binary.byteLength);
			const view = new DataView(glb);
			[0x46546c67, 2, glb.byteLength, jsonBytes.length, 0x4e4f534a].forEach((value, index) => view.setUint32(index * 4, value, true));
			new Uint8Array(glb, 20, jsonBytes.length).set(jsonBytes);
			view.setUint32(20 + jsonBytes.length, binary.byteLength, true);
			view.setUint32(24 + jsonBytes.length, 0x004e4942, true);
			new Uint8Array(glb, 28 + jsonBytes.length).set(new Uint8Array(binary));
			return glb;
		};
		const skinned = new SkinnedModelRenderer(gl);
		const skin = new HumanSkinRenderer(gl);
		const createModel = async (plateList, materialList) => {
			const model = await SkinnedModel.loadFromBytes(gl, buildPlateGlb(plateList), skinned);
			materialList.forEach((material, index) => model.setMaterial(index, material));
			model.update(0);
			return model;
		};
		const createMaterial = (options = {}) => new LitMaterial(Object.assign({ roughnessFactor: 1 }, options));

		// 빛. (면에서 해 쪽 (-1, 0, 1), 스킨 PBR 은 바탕빛 없음, 사람 피부는 키 라이트 하나)
		const prepareRenderer = (renderer) => {
			renderer.setSunDirection(-1, 0, 1);
			renderer.setFogRange(1000, 2000);
			renderer.getLightEnvironment().setLight([1, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
			if (renderer instanceof HumanSkinRenderer) {
				renderer.setLight(0, -1, 0, 1, 1, 1, 1, 1);
				renderer.setLight(1, 0, 0, 1, 0, 0, 0, 0);
				renderer.setLight(2, 0, 0, 1, 0, 0, 0, 0);
				renderer.setAmbientColors([0, 0, 0], [0, 0, 0], [0, 0, 0]);
			}
		};
		prepareRenderer(skinned);
		prepareRenderer(skin);

		const readPixels = () => {
			const pixels = new Uint8Array(width * height * 4);
			gl.readBuffer(gl.COLOR_ATTACHMENT0);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const beginTarget = (framebuffer, colorCount) => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.viewport(0, 0, width, height);
			gl.enable(gl.DEPTH_TEST);
			gl.depthFunc(gl.LEQUAL);
			gl.depthMask(true);
			gl.disable(gl.CULL_FACE);
			gl.disable(gl.BLEND);
			for (let index = 0; index < colorCount; ++index) {
				gl.clearBufferfv(gl.COLOR, index, [0, 0, 0, 1]);
			}
			gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0);
		};
		// 스킨 모형 목록 그리기. ({ model, receives, renderer }, 받기는 모형마다 정한다)
		const drawModels = (renderer, drawList) => {
			const isSkin = renderer instanceof HumanSkinRenderer;
			beginTarget(isSkin ? skinTarget : colorTarget, isSkin ? 4 : 1);
			for (const draw of drawList) {
				renderer.setReceivesCharacterShadow(draw.receives === true);
				renderer.draw(draw.model, viewProjectionElements, identityElements, 0, 0, 10);
			}
			return readPixels();
		};
		const readRed = (pixels, x, y) => pixels[(y * width + x) * 4];
		const readLargestDifference = (first, second) => {
			let largest = 0;
			for (let index = 0; index < first.length; ++index) {
				largest = Math.max(largest, Math.abs(first[index] - second[index]));
			}
			return largest;
		};
		const countDark = (pixels, bottom, top, threshold) => {
			let count = 0;
			for (let y = bottom; y < top; ++y) {
				for (let x = 0; x < width; ++x) {
					count += readRed(pixels, x, y) < threshold ? 1 : 0;
				}
			}
			return count;
		};
		const readMinimum = (pixels) => {
			let minimum = 255;
			for (let index = 0; index < pixels.length; index += 4) {
				minimum = Math.min(minimum, pixels[index]);
			}
			return minimum;
		};

		// 모형. (벽, 위와 아래 반 벽, 벽 앞 0.6 에 뜬 드리우개는 본 그리기에 담지 않는다)
		const whiteMaterial = createMaterial();
		const wall = await createModel([[-2, -1.5, 2, 1.5, 0]], [whiteMaterial]);
		const topWall = await createModel([[-2, 0, 2, 1.5, 0]], [whiteMaterial]);
		const bottomWall = await createModel([[-2, -1.5, 2, 0, 0]], [whiteMaterial]);
		const caster = await createModel([[-0.9, -1, -0.3, 1, 0.6]], [whiteMaterial]);
		const sideDirection = Vector3.create(1, 0, -1);
		const createMap = (resolution, characterResolution) => {
			const shadowMap = new ShadowMap(gl, resolution);
			if (characterResolution > 0) {
				shadowMap.setCharacterShadowEnabled(true);
				shadowMap.setCharacterResolution(characterResolution);
			}
			shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), sideDirection, 4, 0.1, 20);
			shadowMap.fitCharacterLightMatrix([{ center: [0, 0, 0.3], radius: 1.2 }], sideDirection);
			return shadowMap;
		};
		// 판에 드리우기. (장면 칸과 캐릭터 칸에 저마다 드리울 모형, 드리우지 않아도 칸은 비운다)
		const castShadows = (shadowMap, sceneModelList, characterModelList, casterRenderer = skinned) => {
			gl.disable(gl.CULL_FACE);
			shadowMap.beginRender();
			for (const model of sceneModelList) {
				casterRenderer.drawDepth(model, shadowMap.getLightViewProjectionMatrix().getElements(), identityElements);
			}
			if (shadowMap.beginCharacterRender()) {
				for (const model of characterModelList) {
					casterRenderer.drawDepth(model, shadowMap.getCharacterLightViewProjectionMatrix().getElements(), identityElements);
				}
			}
		};
		const plainMap = createMap(256, 0);
		const regionMap = createMap(256, 256);
		const wideMap = createMap(256, 512);
		castShadows(plainMap, [caster], []);
		castShadows(regionMap, [caster], []);
		castShadows(wideMap, [caster], []);
		const filterList = [ShadowFilter.hard, ShadowFilter.pcf3x3, ShadowFilter.pcss16];
		const rendererList = [["pbr", skinned], ["skin", skin]];
		const setRawShadow = (renderer, shadowMap, strength) => {
			renderer.setShadowMap(shadowMap.getDepthTexture(), shadowMap.getLightViewProjectionMatrix().getElements(), 1 / shadowMap.getResolution(), shadowMap.getLightAngularRadius());
			renderer.setShadowStrength(strength);
		};

		// 1. 칸을 켜지 않은 판과 켠 판의 장면 칸.
		outcome.sceneList = [];
		for (const [name, renderer] of rendererList) {
			for (const filter of filterList) {
				renderer.setShadowFilter(filter);
				setRawShadow(renderer, plainMap, 0.8);
				const rawPixels = drawModels(renderer, [{ model: wall }]);
				renderer.setShadow(plainMap, 0.8);
				const objectPixels = drawModels(renderer, [{ model: wall }]);
				const objectReceivedPixels = drawModels(renderer, [{ model: wall, receives: true }]);
				const activeProgram = renderer.getActiveShaderProgram();
				setRawShadow(renderer, plainMap, 0.8);
				const isSameProgram = activeProgram === renderer.getActiveShaderProgram();
				renderer.setShadow(regionMap, 0.8);
				const regionPixels = drawModels(renderer, [{ model: wall }]);
				renderer.setShadow(wideMap, 0.8);
				const widePixels = drawModels(renderer, [{ model: wall }]);
				outcome.sceneList.push({ name: name, filter: filter, objectDifference: readLargestDifference(rawPixels, objectPixels), receivedDifference: readLargestDifference(rawPixels, objectReceivedPixels), isSameProgram: isSameProgram, regionDifference: readLargestDifference(rawPixels, regionPixels), wideDifference: readLargestDifference(rawPixels, widePixels), inside: readRed(regionPixels, 160, 120), outside: readRed(regionPixels, 280, 120), dark: countDark(regionPixels, 0, height, readRed(regionPixels, 280, 120) * 0.6) });
			}
			renderer.setShadowFilter(ShadowFilter.pcf3x3);
		}

		// 2. 대체 조각 소스와 옛 꼭짓점 꼴의 정점 소스. (받기 글이 없는 소스는 장면 칸만, 덮는 자리 안에서는 같은 자리)
		const customFragmentSource = `#version 300 es
precision highp float;
in vec4 lightSpacePosition;
uniform highp sampler2DShadow shadowMapTexture;
uniform float shadowStrength;
uniform float shadowTexelSize;
out vec4 outputColor;
void main() {
	vec3 projected = lightSpacePosition.xyz / lightSpacePosition.w * 0.5 + 0.5;
	float lit = texture(shadowMapTexture, vec3(projected.xy + vec2(shadowTexelSize * 0.25), projected.z - 0.002));
	outputColor = vec4(vec3(mix(1.0, lit, shadowStrength)), 1.0);
}`;
		const oldVertexSource = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 1) in vec3 vertexNormal;
layout(location = 2) in vec2 vertexTextureCoordinate;
layout(location = 3) in uvec4 vertexJoints;
layout(location = 4) in vec4 vertexWeights;
uniform mat4 modelMatrix;
uniform mat4 viewProjectionMatrix;
uniform mat4 lightViewProjectionMatrix;
${JOINT_BLOCK_GLSL}
out vec3 worldPosition;
out vec3 worldNormal;
out vec2 fragmentTextureCoordinate;
out vec4 lightSpacePosition;
${MORPH_GLSL}
void main() {
	vec3 morphedPosition = vertexPosition;
	vec3 morphedNormal = vertexNormal;
	applyMorphTargets(morphedPosition, morphedNormal);
	mat4 skinMatrix = vertexWeights.x * jointMatrices[vertexJoints.x] + vertexWeights.y * jointMatrices[vertexJoints.y] + vertexWeights.z * jointMatrices[vertexJoints.z] + vertexWeights.w * jointMatrices[vertexJoints.w];
	worldPosition = (modelMatrix * skinMatrix * vec4(morphedPosition, 1.0)).xyz;
	worldNormal = normalize(mat3(modelMatrix) * mat3(skinMatrix) * normalize(morphedNormal));
	fragmentTextureCoordinate = vertexTextureCoordinate;
	lightSpacePosition = lightViewProjectionMatrix * vec4(worldPosition, 1.0);
	gl_Position = viewProjectionMatrix * vec4(worldPosition, 1.0);
}`;
		outcome.replacedList = [];
		for (const [name, renderer] of [["fragment", new SkinnedModelRenderer(gl, customFragmentSource)], ["vertex", new SkinnedModelRenderer(gl, null, oldVertexSource)]]) {
			prepareRenderer(renderer);
			setRawShadow(renderer, plainMap, 0.8);
			const rawPixels = drawModels(renderer, [{ model: wall }]);
			renderer.setShadow(plainMap, 0.8);
			const objectPixels = drawModels(renderer, [{ model: wall }]);
			renderer.setShadow(regionMap, 0.8);
			const isProgramKept = renderer.getActiveShaderProgram() === renderer.getShaderProgram();
			const regionPixels = drawModels(renderer, [{ model: wall, receives: true }]);
			const threshold = readRed(rawPixels, 280, 120) * 0.6;
			outcome.replacedList.push({ name: name, objectDifference: readLargestDifference(rawPixels, objectPixels), isProgramKept: isProgramKept, rawDark: countDark(rawPixels, 0, height, threshold), regionDark: countDark(regionPixels, 0, height, threshold), inside: readRed(regionPixels, 160, 120), rawInside: readRed(rawPixels, 160, 120) });
		}

		// 3. 캐릭터 칸에만 드리우기, 두 칸에 모두 드리우기.
		outcome.characterList = [];
		for (const [name, renderer] of rendererList) {
			for (const filter of filterList) {
				renderer.setShadowFilter(filter);
				renderer.setShadow(regionMap, 0.8);
				castShadows(regionMap, [], [caster], renderer);
				const splitPixels = drawModels(renderer, [{ model: topWall, receives: true }, { model: bottomWall, receives: false }]);
				castShadows(regionMap, [caster], [caster], renderer);
				const bothPixels = drawModels(renderer, [{ model: wall, receives: true }]);
				const outside = readRed(splitPixels, 280, 150);
				outcome.characterList.push({ name: name, filter: filter, topDark: countDark(splitPixels, height / 2, height, outside * 0.6), bottomDark: countDark(splitPixels, 0, height / 2, outside * 0.95), topInside: readRed(splitPixels, 160, 150), bottomInside: readRed(splitPixels, 160, 90), outside: outside, bothInside: readRed(bothPixels, 160, 120) });
			}
			renderer.setShadowFilter(ShadowFilter.pcf3x3);
		}

		// 4. 칸 경계. (한 칸을 가리개로 채우고 빈 칸만 받는 벽을 본다, 작은 칸이라 텍셀 하나가 5 화소)
		const cover = await createModel([[37, -3, 43, 3, 5]], [whiteMaterial]);
		const forward = Vector3.create(0, 0, -1);
		outcome.borderList = [];
		for (const [name, renderer] of rendererList) {
			renderer.setShadow(null);
			const litMinimum = readMinimum(drawModels(renderer, [{ model: wall }]));
			for (const filter of filterList) {
				renderer.setShadowFilter(filter);
				for (const filledRegion of ["scene", "character"]) {
					const borderMap = createMap(32, 32);
					const isSceneFilled = filledRegion === "scene";
					borderMap.updateLightMatrix(Vector3.create(isSceneFilled ? 40 : 0, 0, 0), forward, 1, 0.1, 20);
					borderMap.updateCharacterLightMatrix(Vector3.create(isSceneFilled ? 0 : 40, 0, 0), forward, 1, 0.1, 20);
					castShadows(borderMap, isSceneFilled ? [cover] : [], isSceneFilled ? [] : [cover]);
					renderer.setShadow(borderMap, 1);
					outcome.borderList.push({ name: name, filter: filter, filledRegion: filledRegion, minimum: readMinimum(drawModels(renderer, [{ model: wall, receives: true }])), litMinimum: litMinimum });
					borderMap.destroy();
				}
			}
			renderer.setShadowFilter(ShadowFilter.pcf3x3);
		}

		// 5. 그림자 꿰뚫음. (벽에서 드리우개까지 빛 쪽으로 0.6 x √2)
		const extinctionWall = await createModel([[-2, -1.5, 2, 1.5, 0]], [createMaterial({ shadowExtinction: 1 })]);
		const opaqueWall = await createModel([[-2, -1.5, 2, 1.5, 0]], [createMaterial({ shadowExtinction: 1e7 })]);
		const mixedWall = await createModel([[-2, 0, 2, 1.5, 0], [-2, -1.5, 2, 0, 0]], [createMaterial({ shadowExtinction: 1 }), whiteMaterial]);
		castShadows(regionMap, [caster], []);
		castShadows(plainMap, [caster], []);
		const characterOnlyMap = createMap(256, 256);
		castShadows(characterOnlyMap, [], [caster]);
		outcome.extinctionList = [];
		for (const [name, renderer] of rendererList) {
			for (const filter of filterList) {
				renderer.setShadowFilter(filter);
				for (const [region, shadowMap] of [["plain", plainMap], ["scene", regionMap], ["character", characterOnlyMap]]) {
					renderer.setShadow(shadowMap, 1);
					const pixels = drawModels(renderer, [{ model: extinctionWall, receives: true }]);
					const plainPixels = drawModels(renderer, [{ model: wall, receives: true }]);
					const opaquePixels = drawModels(renderer, [{ model: opaqueWall, receives: true }]);
					// 문턱은 3x3 PCF 의 가장자리 값에서 떨어진 것. (스킨 PBR 은 83, 99, 100 을 피한다, 비교를 쌍선형으로 섞지 않는 드라이버에서도 두 판이 같은 열을 가른다)
					const threshold = name === "pbr" ? 92 : 100;
					outcome.extinctionList.push({ name: name, filter: filter, region: region, share: readRed(pixels, 160, 120) / readRed(pixels, 280, 120), opaqueInside: readRed(opaquePixels, 160, 120), plainInside: readRed(plainPixels, 160, 120), opaqueDark: countDark(opaquePixels, 0, height, threshold), plainDark: countDark(plainPixels, 0, height, threshold) });
				}
			}
			renderer.setShadowFilter(ShadowFilter.pcf3x3);
			renderer.setShadow(plainMap, 1);
			const mixedPixels = drawModels(renderer, [{ model: mixedWall }]);
			renderer.setShadowExtinctionEnabled(false);
			const disabledPixels = drawModels(renderer, [{ model: extinctionWall }]);
			renderer.setShadowExtinctionEnabled(true);
			outcome[name + "Mixed"] = { top: readRed(mixedPixels, 160, 180) / readRed(mixedPixels, 280, 180), bottom: readRed(mixedPixels, 160, 60), disabled: readRed(disabledPixels, 160, 120) };
		}

		// 6. 메시 꼴 Lit 의 그림자 꿰뚫음. (재질 값, 그리기 꼴이 먼저, 끄기, 감마 출력을 되돌려 몫을 읽는다)
		const toon = new ToonRenderer(gl);
		toon.setAsyncProgramBuild(false);
		toon.setLight([1, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const createPlate = (left, bottom, right, top, z) => {
			const builder = new MeshBuilder();
			builder.addTriangles(new Float32Array([left, bottom, z, right, bottom, z, right, top, z, left, top, z]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, false, null, null, [0, 0, 1, 0, 1, 1, 0, 1]);
			return toon.createMesh(builder.readArrays());
		};
		const wallMesh = createPlate(-2, -1.5, 2, 1.5, 0);
		const drawToon = (drawCallback) => {
			beginTarget(colorTarget, 1);
			toon.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			drawCallback();
			toon.endFrame();
			return readPixels();
		};
		outcome.meshExtinctionList = [];
		for (const filter of filterList) {
			toon.setShadowFilter(filter);
			for (const [region, shadowMap] of [["plain", plainMap], ["scene", regionMap], ["character", characterOnlyMap]]) {
				toon.setShadow(shadowMap, 1);
				const readShare = (options) => {
					const pixels = drawToon(() => toon.drawMesh(wallMesh, identity, Object.assign({ hasOutline: false, receivesCharacterShadow: true }, options)));
					return (readRed(pixels, 160, 120) / readRed(pixels, 280, 120)) ** 2.2;
				};
				const material = createMaterial({ shadowExtinction: 1, baseColorFactor: [0.9, 0.9, 0.9] });
				const materialShare = readShare({ material: material });
				const optionShare = readShare({ material: material, shadowExtinction: 2 });
				toon.setShadowExtinctionEnabled(false);
				const disabledShare = readShare({ material: material });
				toon.setShadowExtinctionEnabled(true);
				outcome.meshExtinctionList.push({ filter: filter, region: region, material: materialShare, option: optionShare, disabled: disabledShare });
			}
		}
		toon.setShadowFilter(ShadowFilter.pcf3x3);

		// 7. 재질의 렌더 상태. (해를 끄고 빛남 색으로만 그린다, 자리는 화소로 손셈)
		const createGlow = (color, state = {}) => {
			const material = createMaterial({ baseColorFactor: [0, 0, 0], emissiveFactor: color });
			if (state.stencil !== undefined) {
				material.setStencilState(new StencilState(state.stencil));
			}
			if (state.depthCompare !== undefined) {
				material.setDepthCompare(state.depthCompare);
			}
			if (state.depthWrite !== undefined) {
				material.setDepthWrite(state.depthWrite);
			}
			if (state.renderQueue !== undefined) {
				material.setRenderQueue(state.renderQueue);
			}
			return material;
		};
		const RED = [1, 0, 0];
		const GREEN = [0, 1, 0];
		const BLUE = [0, 0, 1];
		const stateRenderer = new SkinnedModelRenderer(gl);
		stateRenderer.setFogRange(1000, 2000);
		stateRenderer.getLightEnvironment().setLight([0, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		const countColor = (pixels, channel) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				count += pixels[index + channel] > 200 && pixels[index + (channel + 1) % 3] < 50 && pixels[index + (channel + 2) % 3] < 50 ? 1 : 0;
			}
			return count;
		};
		const readColors = (pixels) => [0, 1, 2].map((channel) => countColor(pixels, channel));
		// 파란 큰 판(값 5 와 같은 자리만), 초록 큰 판(값 5 가 아닌 자리만), 빨간 1 x 1 판(값 5 를 쓴다)의 차례로 담고 차례 값으로 빨강부터 그린다.
		const maskPlateList = [[-1.5, -1, 1.5, 1, -0.5], [-1.5, -1, 1.5, 1, -0.4], [0, 0, 1, 1, 0]];
		const maskStateList = [
			{ stencil: { reference: 5, compare: CompareFunction.equal }, depthCompare: CompareFunction.always },
			{ stencil: { reference: 5, compare: CompareFunction.notEqual } },
			{ stencil: { reference: 5, passOperation: StencilOperation.replace }, renderQueue: 1000 },
		];
		const maskModel = await createModel(maskPlateList, [createGlow(BLUE, maskStateList[0]), createGlow(GREEN, maskStateList[1]), createGlow(RED, maskStateList[2])]);
		const drawState = (model, framebuffer = colorTarget, prepare = () => {}) => {
			beginTarget(framebuffer, 1);
			prepare();
			stateRenderer.draw(model, viewProjectionElements, identityElements, 0, 0, 10);
			return readPixels();
		};
		outcome.mask = readColors(drawState(maskModel));
		// 가려진 자리만 그리기(깊이 비교 greater), 깊이를 쓰지 않은 앞 판 위에 뒤 판이 덮이기.
		const hiddenModel = await createModel([[-0.5, -0.5, 0.5, 0.5, 0], [-1, -0.25, 1, 0.25, -1]], [createGlow(RED), createGlow(GREEN, { depthCompare: CompareFunction.greater })]);
		outcome.hidden = readColors(drawState(hiddenModel));
		const unwrittenModel = await createModel([[-1, -0.25, 1, 0.25, -1], [-0.5, -0.5, 0.5, 0.5, 0]], [createGlow(GREEN, { renderQueue: 2100 }), createGlow(RED, { depthWrite: false })]);
		outcome.unwritten = readColors(drawState(unwrittenModel));
		// 깊이 상태 돌리기와 GL 부름 수. (부르는 쪽이 건 상태, 상태 캐시가 아니라 GL 에 바로 묻는다)
		const readGlState = () => {
			const read = (name) => WebGL2RenderingContext.prototype.getParameter.call(gl, gl[name]);
			return JSON.stringify([WebGL2RenderingContext.prototype.isEnabled.call(gl, gl.STENCIL_TEST), read("DEPTH_FUNC"), read("DEPTH_WRITEMASK"), read("STENCIL_FUNC"), read("STENCIL_REF"), read("STENCIL_VALUE_MASK"), read("STENCIL_FAIL"), read("STENCIL_PASS_DEPTH_FAIL"), read("STENCIL_PASS_DEPTH_PASS"), read("STENCIL_WRITEMASK")]);
		};
		const setCallerState = () => {
			gl.depthFunc(gl.LESS);
			gl.stencilFunc(gl.GREATER, 9, 0x3F);
			gl.stencilOp(gl.INCR, gl.DECR, gl.INVERT);
			gl.stencilMask(0x0F);
		};
		let stateBefore = "";
		drawState(maskModel, colorTarget, () => {
			setCallerState();
			stateBefore = readGlState();
		});
		outcome.isStateRestored = readGlState() === stateBefore;
		gl.stencilMask(0xFF);
		let stateCallCount = 0;
		const watchedNameList = ["stencilFunc", "stencilOp", "stencilMask", "depthFunc", "depthMask", "enable", "disable"];
		const countStateCalls = (model) => {
			beginTarget(colorTarget, 1);
			const originalList = watchedNameList.map((name) => gl[name]);
			stateCallCount = 0;
			watchedNameList.forEach((name, index) => {
				gl[name] = function (...argumentList) {
					stateCallCount += 1;
					return originalList[index].apply(gl, argumentList);
				};
			});
			stateRenderer.draw(model, viewProjectionElements, identityElements, 0, 0, 10);
			watchedNameList.forEach((name, index) => {
				gl[name] = originalList[index];
			});
			return stateCallCount;
		};
		const defaultModel = await createModel([[-1, -1, 1, 1, 0]], [createGlow(RED)]);
		outcome.defaultStateCallCount = countStateCalls(defaultModel);
		outcome.defaultColors = readColors(drawState(defaultModel));
		// 스텐실이 없는 판. (한 번 알리고 스텐실 없이 그린다, 빨강, 깊이 비교가 always 라 모두 덮는 파랑, 그보다 가까워 모두 덮는 초록의 차례)
		const warningList = [];
		const originalWarn = console.warn;
		console.warn = (text) => warningList.push(text);
		const plainDepthColors = readColors(drawState(maskModel, plainDepthTarget));
		drawState(maskModel, plainDepthTarget);
		console.warn = originalWarn;
		outcome.missing = { colors: plainDepthColors, warningCount: warningList.length, isNamed: warningList.length > 0 && warningList[0].startsWith("SkinnedModelRenderer:") };
		// 사람 피부의 스텐실. (확산 조도 판의 받은 자리 수, 빨간 1 x 1 자리에 5 를 쓰고 큰 판은 그 자리만)
		const skinMaskMaterial = createMaterial();
		skinMaskMaterial.setStencilState(new StencilState({ reference: 5, passOperation: StencilOperation.replace }));
		skinMaskMaterial.setRenderQueue(1000);
		const skinInsideMaterial = createMaterial();
		skinInsideMaterial.setStencilState(new StencilState({ reference: 5, compare: CompareFunction.equal }));
		const skinMaskModel = await createModel([[-1.5, -1, 1.5, 1, 1], [0, 0, 1, 1, 0]], [skinInsideMaterial, skinMaskMaterial]);
		skin.setShadow(null);
		const skinMaskPixels = drawModels(skin, [{ model: skinMaskModel }]);
		let skinMaskCount = 0;
		for (let index = 0; index < skinMaskPixels.length; index += 4) {
			skinMaskCount += skinMaskPixels[index] > 100 ? 1 : 0;
		}
		outcome.skinMaskCount = skinMaskCount;

		// 8. 그리기 줄. (툰 벽에 스킨 모형이 드리우고, 바뀔 때만 그리는 판, 단계 콜백의 스킨 모형이 툰이 쓴 스텐실로 갈린다)
		const readMaterial = new ToonMaterial({ name: "shadowread", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.baseColor = vec3(1.0); }", lightChunk: "void applyLight(ToonSurface surface, inout ToonLighting lighting) { lighting.irradiance = pow(vec3(lighting.shadow), vec3(2.2)); lighting.specular = vec3(0.0); lighting.rim = vec3(0.0); }" });
		const queueMap = createMap(256, 256);
		const drawQueueFrame = (shadowMap, casterShift, isCasterAdded) => {
			const queue = new DrawQueue3D();
			queue.addMesh(wallMesh, identity, { material: readMaterial, hasOutline: false, castsShadow: false, receivesCharacterShadow: true });
			if (isCasterAdded) {
				queue.addShadowCaster((passRenderer, passContext, lightViewProjectionElements) => {
					skinned.drawDepth(caster, lightViewProjectionElements, Matrix4.createTranslation(casterShift, 0, 0).getElements());
				}, { castsShadow: false, castsCharacterShadow: true });
			}
			toon.setShadow(shadowMap, 0.8);
			queue.drawShadows(toon, shadowMap);
			beginTarget(colorTarget, 1);
			queue.drawWithMatrices(toon, viewMatrix, projectionMatrix);
			return readPixels();
		};
		const everyFrameMap = createMap(256, 256);
		everyFrameMap.setUpdateMode(ShadowUpdateMode.everyFrame);
		for (let index = 0; index < 40; ++index) {
			drawQueueFrame(queueMap, 0, true);
		}
		const stillPixels = drawQueueFrame(queueMap, 0, true);
		const movedPixels = drawQueueFrame(queueMap, 0.4, true);
		const removedPixels = drawQueueFrame(queueMap, 0.4, false);
		outcome.queue = { stillDark: countDark(stillPixels, 0, height, 128), inside: readRed(stillPixels, 160, 120), stillDifference: readLargestDifference(stillPixels, drawQueueFrame(everyFrameMap, 0, true)), movedDifference: readLargestDifference(movedPixels, drawQueueFrame(everyFrameMap, 0.4, true)), movedInside: readRed(movedPixels, 192, 120), removedDark: countDark(removedPixels, 0, height, 254) };
		// 카메라 상대 렌더링의 줄 밖 드리우개. (콜백이 그 칸의 렌더 원점을 스킨 모형 렌더러에 건다)
		toon.setCameraRelativeRendering(true);
		const relativeQueue = new DrawQueue3D();
		relativeQueue.addMesh(wallMesh, identity, { material: readMaterial, hasOutline: false, castsShadow: false, receivesCharacterShadow: true });
		relativeQueue.addShadowCaster((passRenderer, passContext, lightViewProjectionElements) => {
			skinned.setRenderOrigin(passRenderer.getRenderOrigin());
			skinned.drawDepth(caster, lightViewProjectionElements, identityElements);
			skinned.setRenderOrigin(null);
		}, { castsShadow: false, castsCharacterShadow: true });
		toon.setShadow(everyFrameMap, 0.8);
		relativeQueue.drawShadows(toon, everyFrameMap);
		beginTarget(colorTarget, 1);
		relativeQueue.drawWithMatrices(toon, viewMatrix, projectionMatrix);
		const relativeQueuePixels = readPixels();
		toon.setCameraRelativeRendering(false);
		let relativeQueueDifference = 0;
		for (let index = 0; index < stillPixels.length; index += 4) {
			relativeQueueDifference += Math.abs(stillPixels[index] - relativeQueuePixels[index]) > 2 ? 1 : 0;
		}
		outcome.queue.relativeDifference = relativeQueueDifference;
		// 점광 아틀라스. (점광 하나가 벽 앞 3 에서 비추고 드리우개의 그림자가 벽 왼쪽에 진다)
		toon.setShadow(null);
		toon.setLight([1, 0, -1], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		toon.setPointLights([{ position: [-0.6, 0, 3], color: [1, 1, 1], intensity: 4, range: 12, castsShadow: true }]);
		const shadowAtlas = new ShadowAtlas(gl, 512, 128);
		shadowAtlas.updateLights(toon.getLightSet().getPointLights());
		toon.setLocalShadows(shadowAtlas, 1);
		const localPixelList = [false, true].map((isCasterAdded) => {
			const queue = new DrawQueue3D();
			queue.addMesh(wallMesh, identity, { material: whiteMaterial, hasOutline: false, castsShadow: false });
			if (isCasterAdded) {
				queue.addShadowCaster((passRenderer, passContext, lightViewProjectionElements) => skinned.drawDepth(caster, lightViewProjectionElements, identityElements));
			}
			queue.drawLocalShadows(toon, shadowAtlas);
			beginTarget(colorTarget, 1);
			queue.drawWithMatrices(toon, viewMatrix, projectionMatrix);
			return readPixels();
		});
		outcome.local = { lit: readRed(localPixelList[0], 112, 120), shadowed: readRed(localPixelList[1], 112, 120), aside: readRed(localPixelList[1], 280, 120), litAside: readRed(localPixelList[0], 280, 120) };
		toon.setLocalShadows(null);
		toon.setPointLights([]);
		// 툰 1 x 1 판이 7 을 쓰고, 단계 콜백의 스킨 판이 그 자리만 그린다. 뒤의 툰 판은 상태가 돌아와 다 그려진다.
		const toonMaskMesh = createPlate(0, 0, 1, 1, 0);
		const toonTailMesh = createPlate(-1.5, -1.25, -0.5, -0.75, 0.5);
		const stageModel = await createModel([[-1.5, -1, 1.5, 1, 1]], [createGlow(BLUE, { stencil: { reference: 7, compare: CompareFunction.equal } })]);
		const stageQueue = new DrawQueue3D();
		toon.setShadow(null);
		stageQueue.addMesh(toonMaskMesh, identity, { material: readMaterial, hasOutline: false, stencilState: new StencilState({ reference: 7, passOperation: StencilOperation.replace }) });
		stageQueue.addPass(DrawStage3D.afterOpaque, () => stateRenderer.draw(stageModel, viewProjectionElements, identityElements, 0, 0, 10));
		stageQueue.addMesh(toonTailMesh, identity, { material: readMaterial, hasOutline: false, alpha: 0.99 });
		beginTarget(colorTarget, 1);
		stageQueue.drawWithMatrices(toon, viewMatrix, projectionMatrix);
		const stagePixels = readPixels();
		let tailCount = 0;
		for (let index = 0; index < stagePixels.length; index += 4) {
			tailCount += stagePixels[index] > 240 ? 1 : 0;
		}
		outcome.stage = { blue: countColor(stagePixels, 2), tail: tailCount };

		// 9. 카메라 상대. (판은 월드 행렬로 드리우고, 그리기는 렌더 원점을 뺀 값으로, 행렬은 setShadow 가 판에서 짓는다)
		castShadows(regionMap, [caster], [caster]);
		outcome.relativeList = [];
		for (const [name, renderer] of rendererList) {
			renderer.setShadow(regionMap, 1);
			const worldPixels = drawModels(renderer, [{ model: extinctionWall, receives: true }]);
			const origin = [0.5, 0.25, 10];
			const relativeView = Matrix4.createLookAt(Vector3.create(-0.5, -0.25, 0), Vector3.create(-0.5, -0.25, -10), Vector3.create(0, 1, 0));
			const relativeMatrix = projectionMatrix.clone();
			relativeMatrix.multiply(relativeView);
			renderer.setRenderOrigin(origin);
			const isSkin = renderer instanceof HumanSkinRenderer;
			beginTarget(isSkin ? skinTarget : colorTarget, isSkin ? 4 : 1);
			renderer.draw(extinctionWall, relativeMatrix.getElements(), identityElements, 0, 0, 10);
			const relativePixels = readPixels();
			renderer.setRenderOrigin(null);
			let differenceCount = 0;
			for (let index = 0; index < worldPixels.length; index += 4) {
				differenceCount += Math.abs(worldPixels[index] - relativePixels[index]) > 2 ? 1 : 0;
			}
			outcome.relativeList.push({ name: name, differenceCount: differenceCount, inside: readRed(relativePixels, 160, 120), worldInside: readRed(worldPixels, 160, 120) });
		}

		gl.activeTexture(gl.TEXTURE1);
		outcome.isSamplerReleased = gl.getParameter(gl.SAMPLER_BINDING) === null;
		gl.activeTexture(gl.TEXTURE0);
		outcome.shaderNames = [skinned.getShader() === ShaderLibrary.find("vanilla/lit"), skin.getShader() === ShaderLibrary.find("vanilla/skin")];
		outcome.error = gl.getError();
		return outcome;
	});
}
finally {
	await browser.close();
	server.close();
}

if (process.argv.includes("--print")) {
	console.log(JSON.stringify(result, null, 1));
}
const isNear = (value, expected, tolerance) => Math.abs(value - expected) <= tolerance;
checkEqual(consoleErrorList.length, 0, "콘솔 오류 " + consoleErrorList.join("; "));
checkEqual(result.error, 0, "GL 오류");
check(result.isSamplerReleased, "그림자 유닛의 샘플러 객체를 풂");
// 1. 장면 칸.
for (const scene of result.sceneList) {
	const name = scene.name + " " + scene.filter;
	checkEqual(scene.objectDifference, 0, name + " 칸을 켜지 않은 판은 setShadow 와 setShadowMap 의 화면이 같음");
	checkEqual(scene.receivedDifference, 0, name + " 칸을 켜지 않은 판에서 캐릭터 칸 받기를 켜도 그대로");
	check(scene.isSameProgram, name + " 칸을 켜지 않은 판은 같은 프로그램");
	check(scene.regionDifference <= 1, name + " 칸을 켠 판의 장면 칸 그림자가 켜지 않은 판과 같음 " + scene.regionDifference);
	check(scene.wideDifference <= 1, name + " 캐릭터 칸이 더 큰 판의 장면 칸도 같음 " + scene.wideDifference);
	check(isNear(scene.inside, scene.outside * 0.2, 1.5), name + " 그림자 안 " + scene.inside + " / " + scene.outside);
	check(isNear(scene.dark, 48 * 160, 500), name + " 그림자 화소 " + scene.dark);
}
// 2. 대체 소스.
for (const replaced of result.replacedList) {
	checkEqual(replaced.objectDifference, 0, replaced.name + " 대체 소스는 칸을 켜지 않은 판에서 그대로");
	check(replaced.isProgramKept, replaced.name + " 대체 소스의 프로그램 그대로");
	check(isNear(replaced.regionDark, replaced.rawDark, 200) && replaced.rawDark > 7000, replaced.name + " 대체 소스도 칸을 켠 판의 장면 칸을 같은 자리로 읽음 " + replaced.regionDark + " / " + replaced.rawDark);
	check(isNear(replaced.inside, replaced.rawInside, 1), replaced.name + " 대체 소스의 그림자 안 " + replaced.inside);
}
// 3. 캐릭터 칸. (그림자는 0.6 x 2 월드라 위아래 반이 48 x 80 화소)
for (const character of result.characterList) {
	const name = character.name + " " + character.filter;
	check(isNear(character.topDark, 48 * 80, 250), name + " 캐릭터 칸을 받는 모형의 그림자 화소 " + character.topDark);
	checkEqual(character.bottomDark, 0, name + " 받지 않는 모형에는 캐릭터 칸의 그림자가 없음");
	check(isNear(character.topInside, character.outside * 0.2, 1.5), name + " 캐릭터 칸 그림자 안 " + character.topInside + " / " + character.outside);
	check(isNear(character.bottomInside, character.outside, 1), name + " 받지 않는 모형의 같은 자리 " + character.bottomInside);
	check(isNear(character.bothInside, character.outside * 0.2, 1.5), name + " 두 칸이 겹친 곳은 한 번만 어두움 " + character.bothInside);
}
// 4. 칸 경계.
for (const border of result.borderList) {
	check(border.minimum >= border.litMinimum - 1, border.name + " " + border.filter + " " + border.filledRegion + " 칸을 채워도 빈 칸이 어두워지지 않음 " + border.minimum + " / " + border.litMinimum);
}
// 5, 6. 그림자 꿰뚫음.
const wallDistance = 0.6 * Math.SQRT2;
for (const extinction of result.extinctionList) {
	const name = extinction.name + " " + extinction.filter + " " + extinction.region;
	check(isNear(extinction.share, Math.exp(-wallDistance), 0.02), name + " 꿰뚫음 1 의 받는 몫 " + extinction.share.toFixed(4) + " (기대 " + Math.exp(-wallDistance).toFixed(4) + ")");
	check(isNear(extinction.opaqueInside, extinction.plainInside, 1), name + " 아주 큰 꿰뚫음은 보통 그림자 " + extinction.opaqueInside);
	check(isNear(extinction.opaqueDark, extinction.plainDark, 60), name + " 아주 큰 꿰뚫음의 그림자 화소 " + extinction.opaqueDark + " / " + extinction.plainDark);
}
for (const name of ["pbr", "skin"]) {
	const mixed = result[name + "Mixed"];
	check(isNear(mixed.top, Math.exp(-wallDistance), 0.02), name + " 한 모형에서 꿰뚫음을 켠 재질 " + mixed.top.toFixed(4));
	check(mixed.bottom <= 1, name + " 한 모형에서 꿰뚫음을 켜지 않은 재질은 보통 그림자 " + mixed.bottom);
	check(mixed.disabled <= 1, name + " 꿰뚫음을 끄면 보통 그림자 " + mixed.disabled);
}
for (const extinction of result.meshExtinctionList) {
	const name = "메시 꼴 Lit " + extinction.filter + " " + extinction.region;
	check(isNear(extinction.material, Math.exp(-wallDistance), 0.025), name + " 재질 값의 받는 몫 " + extinction.material.toFixed(4));
	check(isNear(extinction.option, Math.exp(-2 * wallDistance), 0.025), name + " 그리기 꼴이 먼저 " + extinction.option.toFixed(4));
	check(extinction.disabled <= 0.01, name + " 끄면 보통 그림자 " + extinction.disabled.toFixed(4));
}
// 7. 렌더 상태. (빨강 80 x 80, 파랑은 그 자리를 덮고, 초록은 240 x 160 에서 그 자리를 뺀 것)
checkEqual(result.mask.join(","), [0, 240 * 160 - 80 * 80, 80 * 80].join(","), "스텐실로 가른 화소 수");
checkEqual(result.hidden.join(","), [80 * 80 - 80 * 40, 80 * 40, 0].join(","), "가려진 자리만 그린 화소 수");
checkEqual(result.unwritten.join(","), [80 * 80 - 80 * 40, 160 * 40, 0].join(","), "깊이를 쓰지 않은 앞 판을 뒤 판이 덮음");
check(result.isStateRestored, "그린 뒤 부르는 쪽의 깊이와 스텐실 상태로 돌아옴");
checkEqual(result.defaultStateCallCount, 0, "처음 값인 재질은 상태를 거는 GL 부름이 없음");
checkEqual(result.defaultColors.join(","), [160 * 160, 0, 0].join(","), "처음 값인 재질의 화소");
checkEqual(result.missing.colors.join(","), [0, 240 * 160, 0].join(","), "스텐실이 없는 판은 스텐실 없이 그림");
checkEqual(result.missing.warningCount, 1, "스텐실이 없는 판은 한 번만 알림");
check(result.missing.isNamed, "알림 글에 렌더러 이름");
checkEqual(result.skinMaskCount, 80 * 80, "사람 피부도 스텐실로 가름");
// 8. 그리기 줄.
check(isNear(result.queue.stillDark, 48 * 160, 400), "줄 밖 드리우개의 그림자 화소 " + result.queue.stillDark);
check(isNear(result.queue.inside, 51, 1), "줄 밖 드리우개의 그림자 안 " + result.queue.inside);
checkEqual(result.queue.stillDifference, 0, "바뀔 때만 그리는 판이 매 프레임 그린 판과 같음");
checkEqual(result.queue.movedDifference, 0, "줄 밖 드리우개가 움직인 프레임도 같음");
check(isNear(result.queue.movedInside, 51, 1), "움직인 그림자 안 " + result.queue.movedInside);
checkEqual(result.queue.removedDark, 0, "줄 밖 드리우개를 빼면 그림자가 없어짐");
check(result.queue.relativeDifference <= 60, "카메라 상대 렌더링의 줄 밖 드리우개 " + result.queue.relativeDifference);
check(result.local.lit > 100 && result.local.shadowed <= 1 && result.local.aside === result.local.litAside, "점광 아틀라스에도 줄 밖 드리우개가 드리움 " + JSON.stringify(result.local));
checkEqual(result.stage.blue, 80 * 80, "단계 콜백의 스킨 모형이 툰이 쓴 스텐실로 갈림");
checkEqual(result.stage.tail, 80 * 40, "그 뒤의 툰은 다 그려짐");
// 9. 카메라 상대.
for (const relative of result.relativeList) {
	check(relative.differenceCount <= 60, relative.name + " 카메라 상대의 화면이 같음 " + relative.differenceCount);
	check(isNear(relative.inside, relative.worldInside, 2), relative.name + " 카메라 상대의 그림자 안 " + relative.inside + " / " + relative.worldInside);
}
const probeList = [
	"장면 " + result.sceneList.map((scene) => scene.inside + "/" + scene.outside + "/" + scene.dark).join(" "),
	"캐릭터 " + result.characterList.map((character) => character.topInside + "/" + character.bothInside + "/" + character.topDark).join(" "),
	"꿰뚫음 " + result.extinctionList.map((extinction) => extinction.share.toFixed(3)).join(" "),
	"메시 꿰뚫음 " + result.meshExtinctionList.map((extinction) => extinction.material.toFixed(3) + "/" + extinction.option.toFixed(3)).join(" "),
	"상태 " + result.mask.concat(result.hidden, result.unwritten, [result.skinMaskCount]).join(" "),
	"줄 " + [result.queue.stillDark, result.queue.inside, result.queue.movedInside, result.stage.blue, result.stage.tail].join(" "),
	"상대 " + result.relativeList.map((relative) => relative.inside + "/" + relative.differenceCount).join(" "),
];
console.log("탐침 " + probeList.join(" | "));
finish("skinnedshadowstate");

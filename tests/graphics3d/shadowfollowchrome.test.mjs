//==============================================================================
// 한 번 건 그림자 판을 받는 렌더러가 스스로 따라가는지 보는 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/shadowfollowchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 160 x 120 판에 벽과 그 앞의 드리우개 둘(장면 칸에 드리우는 것, 캐릭터 칸에만 드리우는 것)을 그린다. (드리우개의 몸은 그리지 않는다)
//   받는 쪽은 툰, 메시 꼴 Lit, 스킨 PBR(SkinnedModelRenderer), 사람 피부(HumanSkinRenderer) 넷이다. 점광과 스포트라이트는 사람 피부가 받지 않아 셋이다.
// - 해 그림자: 빛 방향, 초점, 치우침, 캐릭터 칸 켬과 옮김과 크기와 끔, 해상도, 빛 각반지름, 덮는 너비를 프레임마다 하나씩 바꾼다.
//   처음에 한 번만 건 화면이, 프레임마다 다시 건 화면과, 프레임마다 판을 새로 지어 건 화면과 바이트까지 같다. (월드 원점, 카메라 상대, PCSS, 장면 빛에 건 것)
// - 점광과 스포트라이트: 빛을 옮기고, 드리우지 않는 빛을 앞에 끼워 차례를 밀고, 빛을 빼고 넣고, 아틀라스와 칸의 크기를 바꾼다. 같은 세 화면이 같다.
// - 깊이를 다시 그리지 않은 프레임: 빛만 옮기고 드리우기를 건너뛴 프레임, interval 의 사이 프레임, 그린 뒤에 드리우는 차례에서도 받는 행렬이 깊이를 그린 행렬이다. (깊이를 그린 때의 화면과 같다)
// - 드리우개를 구운 뒤(onChange) 빛이 움직였다 멈추는 차례도 매 프레임 그려 다시 건 화면과 같다.
// - 바뀐 것이 없는 프레임은 같은 값을 다시 정해도 GL 부름 수가 그대로다.
// - 상자(0.9 x 0.9 x 0.05)를 뒤에서 비추면 앞면이 다 그늘이다. (빛을 돌린 뒤 다시 걸지 않는다)
// - 끝에 찍는 탐침 값은 러스트 판 tests/shadowfollow.rs 와 같은 장면이다.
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
		response.end("<!doctype html><title>shadowfollow</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
		const { SkinnedModel, SkinnedModelRenderer, HumanSkinRenderer, LitMaterial, ToonMaterial, ToonRenderer, DrawQueue3D, MeshBuilder, createBoxGeometry, ShadowAtlas, ShadowMap, ShadowFilter, ShadowUpdateMode, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const width = 160;
		const height = 120;
		const identity = Matrix4.createIdentity();
		const identityElements = identity.getElements();
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		// GL 부름 수. (컨텍스트의 함수를 모두 센다)
		let callCount = 0;
		for (const name of Object.getOwnPropertyNames(WebGL2RenderingContext.prototype)) {
			const descriptor = Object.getOwnPropertyDescriptor(WebGL2RenderingContext.prototype, name);
			if (name === "constructor" || typeof descriptor.value !== "function") {
				continue;
			}
			const original = descriptor.value.bind(gl);
			gl[name] = (...argumentList) => {
				callCount += 1;
				return original(...argumentList);
			};
		}

		// 카메라. (벽을 바로 본다)
		const eyePosition = Vector3.create(0.3, 0.2, 6);
		const eyeOrigin = [0.3, 0.2, 6];
		const camera = new Camera3D();
		camera.setPerspective(0.6, 0.1, 30);
		camera.setAspectRatio(width / height);
		camera.lookAt(eyePosition, Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));

		// 사람 피부의 판. (색 판 넷, 첫 판이 확산 조도)
		const skinTarget = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, skinTarget);
		const bufferList = [];
		for (let index = 0; index < 4; ++index) {
			const renderbuffer = gl.createRenderbuffer();
			gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
			gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
			gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + index, gl.RENDERBUFFER, renderbuffer);
			bufferList.push(gl.COLOR_ATTACHMENT0 + index);
		}
		const depthRenderbuffer = gl.createRenderbuffer();
		gl.bindRenderbuffer(gl.RENDERBUFFER, depthRenderbuffer);
		gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
		gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRenderbuffer);
		gl.drawBuffers(bufferList);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);

		// 판의 자리. ([왼쪽, 아래, 오른쪽, 위, z], 벽, 장면 칸의 드리우개, 캐릭터 칸의 드리우개)
		const wallPlate = [-3, -2.5, 3, 2.5, 0];
		const scenePlate = [-0.75, -0.35, 0.15, 0.55, 0.6];
		const characterPlate = [0.45, -0.2, 0.75, 0.6, 0.5];

		// 툰과 메시 꼴 Lit. (받는 몫을 그대로 내는 재질, 점광 시험은 엔진 툰 그대로)
		const toonRenderer = new ToonRenderer(gl);
		toonRenderer.setAsyncProgramBuild(false);
		const readMaterial = new ToonMaterial({ name: "shadowread", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.baseColor = vec3(1.0); }", lightChunk: "void applyLight(ToonSurface surface, inout ToonLighting lighting) { lighting.irradiance = pow(vec3(lighting.shadow), vec3(2.2)); lighting.specular = vec3(0.0); lighting.rim = vec3(0.0); }" });
		const litMaterial = new LitMaterial({ roughnessFactor: 1 });
		const createPlateMesh = ([left, bottom, right, top, z]) => {
			const builder = new MeshBuilder();
			builder.addTriangles(new Float32Array([left, bottom, z, right, bottom, z, right, top, z, left, top, z]), new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, false, null, null, [0, 0, 1, 0, 1, 1, 0, 1]);
			return toonRenderer.createMesh(builder.readArrays());
		};
		const wallMesh = createPlateMesh(wallPlate);
		const sceneMesh = createPlateMesh(scenePlate);
		const characterMesh = createPlateMesh(characterPlate);
		const boxBuilder = new MeshBuilder();
		boxBuilder.addPart(createBoxGeometry(0.9, 0.9, 0.05), identity, "#ffffff", { hasOutline: false });
		const boxMesh = toonRenderer.createMesh(boxBuilder.readArrays());

		// 스킨 모형. (+z 를 보는 네모 판 하나의 GLB, skinnedshadowstatechrome 의 buildPlateGlb 와 같은 꼴)
		const buildPlateGlb = ([left, bottom, right, top, z]) => {
			const binary = new ArrayBuffer(108);
			new Float32Array(binary, 0, 12).set([left, bottom, z, right, bottom, z, right, top, z, left, top, z]);
			new Float32Array(binary, 48, 12).set([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
			new Uint16Array(binary, 96, 6).set([0, 1, 2, 0, 2, 3]);
			const json = {
				asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
				meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
				accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [left, bottom, z], max: [right, top, z] }, { bufferView: 1, componentType: 5126, count: 4, type: "VEC3" }, { bufferView: 2, componentType: 5123, count: 6, type: "SCALAR" }],
				bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 48 }, { buffer: 0, byteOffset: 96, byteLength: 12 }],
				buffers: [{ byteLength: 108 }],
			};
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
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const skinRenderer = new HumanSkinRenderer(gl);
		const createModel = async (plate) => {
			const model = await SkinnedModel.loadFromBytes(gl, buildPlateGlb(plate), skinnedRenderer);
			model.setMaterial(0, new LitMaterial({ roughnessFactor: 1 }));
			model.update(0);
			return model;
		};
		const wallModel = await createModel(wallPlate);
		const sceneModel = await createModel(scenePlate);
		const characterModel = await createModel(characterPlate);
		for (const renderer of [skinnedRenderer, skinRenderer]) {
			renderer.setSunDirection(0, 0, 1);
			renderer.setFogRange(1000, 2000);
			renderer.setReceivesCharacterShadow(true);
		}
		skinRenderer.setLight(0, 0, 0, 1, 1, 1, 1, 1);
		skinRenderer.setLight(1, 0, 0, 1, 0, 0, 0, 0);
		skinRenderer.setLight(2, 0, 0, 1, 0, 0, 0, 0);
		skinRenderer.setAmbientColors([0, 0, 0], [0, 0, 0], [0, 0, 0]);

		const isMeshKind = (kind) => kind === "toon" || kind === "lit";
		const readSkinnedRenderer = (kind) => kind === "pbr" ? skinnedRenderer : skinRenderer;
		// 해의 색. (점광 시험은 해를 끈다)
		const setSunColor = (kind, value) => {
			const lightEnvironment = isMeshKind(kind) ? toonRenderer.getLightSet().getLightEnvironment() : readSkinnedRenderer(kind).getLightEnvironment();
			lightEnvironment.setLight([0, 0, -1], [value, value, value], [0.02, 0.02, 0.02], [0.02, 0.02, 0.02]);
		};
		const queue = new DrawQueue3D();
		const prepareQueue = (kind, isLocal) => {
			const material = kind === "lit" ? litMaterial : (isLocal ? undefined : readMaterial);
			const options = material !== undefined ? { hasOutline: false, material: material } : { hasOutline: false };
			queue.clear();
			queue.addMesh(wallMesh, identity, Object.assign({ castsShadow: false, receivesCharacterShadow: true }, options));
			queue.addMesh(sceneMesh, identity, Object.assign({ isBodyDrawn: false }, options));
			queue.addMesh(characterMesh, identity, Object.assign({ isBodyDrawn: false, castsShadow: isLocal, castsCharacterShadow: true }, options));
		};
		const beginSkinnedState = () => {
			gl.enable(gl.DEPTH_TEST);
			gl.depthFunc(gl.LEQUAL);
			gl.depthMask(true);
			gl.disable(gl.CULL_FACE);
			gl.disable(gl.BLEND);
		};
		// 벽 그리고 읽기.
		const drawReceivers = (kind, isRelative) => {
			const framebuffer = kind === "skin" ? skinTarget : null;
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.viewport(0, 0, width, height);
			gl.depthMask(true);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			if (isMeshKind(kind)) {
				toonRenderer.setCameraRelativeRendering(isRelative);
				queue.draw(toonRenderer, camera);
			}
			else {
				const renderer = readSkinnedRenderer(kind);
				beginSkinnedState();
				renderer.setRenderOrigin(isRelative ? eyeOrigin : null);
				renderer.draw(wallModel, (isRelative ? camera.getRelativeViewProjectionMatrix() : camera.getViewProjectionMatrix()).getElements(), identityElements, eyeOrigin[0], eyeOrigin[1], eyeOrigin[2]);
			}
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			return pixels;
		};
		// 해 그림자 드리우기. (툰과 Lit 은 그리기 줄, 스킨은 판에 바로)
		const castSun = (kind, isRelative, shadowMap) => {
			if (isMeshKind(kind)) {
				toonRenderer.setCameraRelativeRendering(isRelative);
				queue.drawShadows(toonRenderer, shadowMap);
				return;
			}
			const renderer = readSkinnedRenderer(kind);
			beginSkinnedState();
			shadowMap.beginRender();
			const focusPosition = shadowMap.getFocusPosition();
			renderer.setRenderOrigin(isRelative ? focusPosition : null);
			renderer.drawDepth(sceneModel, (isRelative ? shadowMap.getRelativeLightViewProjectionMatrix(focusPosition) : shadowMap.getLightViewProjectionMatrix()).getElements(), identityElements);
			if (shadowMap.beginCharacterRender()) {
				const characterFocusPosition = shadowMap.getCharacterFocusPosition();
				renderer.setRenderOrigin(isRelative ? characterFocusPosition : null);
				renderer.drawDepth(characterModel, (isRelative ? shadowMap.getRelativeCharacterLightViewProjectionMatrix(characterFocusPosition) : shadowMap.getCharacterLightViewProjectionMatrix()).getElements(), identityElements);
			}
		};
		// 점광과 스포트라이트 그림자 드리우기.
		const castLocal = (kind, isRelative, shadowAtlas) => {
			if (isMeshKind(kind)) {
				toonRenderer.setCameraRelativeRendering(isRelative);
				queue.drawLocalShadows(toonRenderer, shadowAtlas);
				return;
			}
			const renderer = readSkinnedRenderer(kind);
			beginSkinnedState();
			shadowAtlas.beginRender();
			for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
				const tile = shadowAtlas.getTile(tileIndex);
				shadowAtlas.beginTile(tileIndex);
				renderer.setRenderOrigin(isRelative ? tile.position : null);
				const elements = (isRelative ? tile.relativeViewProjectionMatrix : tile.viewProjectionMatrix).getElements();
				renderer.drawDepth(sceneModel, elements, identityElements);
				renderer.drawDepth(characterModel, elements, identityElements);
			}
		};
		const receiveSun = (kind, shadowMap, isEnvironment) => {
			if (!isMeshKind(kind)) {
				readSkinnedRenderer(kind).setShadow(shadowMap, 0.8);
			}
			else if (isEnvironment) {
				toonRenderer.getLightSet().getLightEnvironment().setShadowMap(shadowMap, 0.8);
			}
			else {
				toonRenderer.setShadow(shadowMap, 0.8);
			}
		};
		const receiveLocal = (kind, shadowAtlas, isEnvironment) => {
			if (!isMeshKind(kind)) {
				readSkinnedRenderer(kind).getLightEnvironment().setShadowAtlas(shadowAtlas, 0.8);
			}
			else if (isEnvironment) {
				toonRenderer.getLightSet().getLightEnvironment().setShadowAtlas(shadowAtlas, 0.8);
			}
			else {
				toonRenderer.setLocalShadows(shadowAtlas, 0.8);
			}
		};
		const setFilter = (kind, filter) => {
			(isMeshKind(kind) ? toonRenderer : readSkinnedRenderer(kind)).setShadowFilter(filter);
		};
		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				count += first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] ? 1 : 0;
			}
			return count;
		};

		// 해 그림자의 걸음. (바꾸는 것만, 나머지는 앞 걸음 그대로)
		const sunStart = { direction: [0.35, 0.2, -1], focus: [0, 0, 0], extent: 3, bias: [1, 1], characterResolution: 0, characterCenter: [0.6, 0.2, 0.2], characterRadius: 1.5, resolution: 256, lightAngularRadius: 0.02 };
		const sunStepList = [
			{},
			{ direction: [-0.35, -0.25, -1] },
			{},
			{ focus: [2.7, 0.4, 0] },
			{ focus: [0.1, 0, 0] },
			{ bias: [0.5, 2.5] },
			{ characterResolution: 256 },
			{ characterCenter: [0.8, 0.5, 0.1], characterRadius: 1.9 },
			{ characterResolution: 64 },
			{ characterResolution: 0 },
			{ resolution: 64 },
			{ lightAngularRadius: 0.4 },
			{ extent: 2 },
		];
		const applySunStep = (shadowMap, state, step) => {
			Object.assign(state, step);
			if (step.bias !== undefined) {
				shadowMap.setBias(state.bias[0], state.bias[1]);
			}
			if (step.lightAngularRadius !== undefined) {
				shadowMap.setLightAngularRadius(state.lightAngularRadius);
			}
			if (step.resolution !== undefined) {
				shadowMap.setResolution(state.resolution);
			}
			if (step.characterResolution !== undefined) {
				shadowMap.setCharacterShadowEnabled(state.characterResolution > 0);
				shadowMap.setCharacterResolution(state.characterResolution);
			}
			const direction = Vector3.create(state.direction[0], state.direction[1], state.direction[2]);
			shadowMap.updateLightMatrix(Vector3.create(state.focus[0], state.focus[1], state.focus[2]), direction, state.extent, 0.5, 20);
			shadowMap.fitCharacterLightMatrix([{ center: state.characterCenter, radius: state.characterRadius }], direction);
		};
		// 걸음을 차례로 그리기. (mode: once 처음에 한 번만 걸기, reset 프레임마다 다시 걸기, fresh 프레임마다 판을 새로 지어 걸기)
		// - options: isRelative, filter, isEnvironment, updateMode [방식, 간격], isCastAfter (그린 뒤에 드리우기), castList (드리울 프레임인지)
		const runSun = (kind, mode, stepList, options = {}) => {
			const isRelative = options.isRelative === true;
			setSunColor(kind, 1);
			setFilter(kind, options.filter !== undefined ? options.filter : ShadowFilter.pcf3x3);
			if (isMeshKind(kind)) {
				prepareQueue(kind, false);
			}
			const createMap = () => {
				const createdMap = new ShadowMap(gl, sunStart.resolution);
				if (options.updateMode !== undefined) {
					createdMap.setUpdateMode(options.updateMode[0], options.updateMode[1]);
				}
				return createdMap;
			};
			const state = Object.assign({}, sunStart);
			let shadowMap = createMap();
			if (mode === "once") {
				receiveSun(kind, shadowMap, options.isEnvironment === true);
			}
			const frameList = [];
			stepList.forEach((step, index) => {
				if (mode === "fresh") {
					Object.assign(state, step);
					shadowMap.destroy();
					shadowMap = createMap();
					applySunStep(shadowMap, state, Object.assign({}, state));
				}
				else {
					applySunStep(shadowMap, state, step);
				}
				const isCast = options.castList === undefined || options.castList[index];
				if (isCast && options.isCastAfter !== true) {
					castSun(kind, isRelative, shadowMap);
				}
				if (mode !== "once") {
					receiveSun(kind, shadowMap, options.isEnvironment === true);
				}
				frameList.push(drawReceivers(kind, isRelative));
				if (isCast && options.isCastAfter === true) {
					castSun(kind, isRelative, shadowMap);
				}
			});
			// 바뀐 것이 없는 프레임의 GL 부름 수. (판을 건드리지 않은 프레임, 같은 값을 다시 정한 프레임)
			const countList = [];
			if (mode === "once" && options.isCounted === true) {
				for (const isRepeated of [false, false, true, false]) {
					callCount = 0;
					if (isRepeated) {
						const sameState = Object.assign({}, state);
						delete sameState.resolution;
						delete sameState.characterResolution;
						applySunStep(shadowMap, state, sameState);
					}
					castSun(kind, isRelative, shadowMap);
					drawReceivers(kind, isRelative);
					countList.push(callCount);
				}
				countList.shift(); // 마지막 걸음 바로 뒤의 프레임은 세지 않는다. (그 걸음이 바꾼 것이 남아 있다)
			}
			receiveSun(kind, null, false);
			shadowMap.destroy();
			setFilter(kind, ShadowFilter.pcf3x3);
			return { frameList: frameList, countList: countList };
		};
		const compareFrames = (firstList, secondList) => firstList.map((pixels, index) => countDifferent(pixels, secondList[index]));
		const readChanges = (frameList) => frameList.slice(1).map((pixels, index) => countDifferent(pixels, frameList[index]));

		const outcome = { sunList: [], sunWaitList: [], localList: [], localWaitList: [] };
		const kindList = ["toon", "lit", "pbr", "skin"];
		for (const kind of kindList) {
			const variantList = [["월드", {}], ["카메라 상대", { isRelative: true }], ["PCSS", { filter: ShadowFilter.pcss16 }]];
			if (isMeshKind(kind)) {
				variantList.push(["장면 빛", { isEnvironment: true }], ["매 프레임", { updateMode: [ShadowUpdateMode.everyFrame, 1] }]);
			}
			for (const [name, options] of variantList) {
				const once = runSun(kind, "once", sunStepList, Object.assign({ isCounted: true }, options));
				const reset = runSun(kind, "reset", sunStepList, options);
				const fresh = runSun(kind, "fresh", sunStepList, options);
				outcome.sunList.push({ kind: kind, name: name, resetDifference: compareFrames(once.frameList, reset.frameList), freshDifference: compareFrames(once.frameList, fresh.frameList), changeList: readChanges(fresh.frameList), countList: once.countList });
			}
			// 깊이를 다시 그리지 않은 프레임. (빛 방향과 초점만 바꾼다)
			const moveStepList = [{}, { direction: [0.1, -0.3, -1] }, { focus: [2.7, 0.4, 0], direction: [-0.2, 0.1, -1] }, { focus: [0, 0, 0], direction: [-0.35, -0.25, -1] }, { direction: [0.3, 0.3, -1] }];
			for (const [name, options] of [["월드", {}], ["카메라 상대", { isRelative: true }]]) {
				const drawn = runSun(kind, "fresh", moveStepList, options).frameList;
				for (const mode of ["once", "reset"]) {
					const skipped = runSun(kind, mode, moveStepList, Object.assign({ castList: [true, false, false, true, false] }, options)).frameList;
					outcome.sunWaitList.push({ kind: kind, name: name + " 건너뜀 " + mode, differenceList: skipped.map((pixels, index) => countDifferent(pixels, drawn[[0, 0, 0, 3, 3][index]])) });
					const after = runSun(kind, mode, moveStepList, Object.assign({ isCastAfter: true }, options)).frameList;
					outcome.sunWaitList.push({ kind: kind, name: name + " 그린 뒤 드리움 " + mode, differenceList: after.slice(1).map((pixels, index) => countDifferent(pixels, drawn[index])) });
					if (isMeshKind(kind)) {
						const interval = runSun(kind, mode, moveStepList, Object.assign({ updateMode: [ShadowUpdateMode.interval, 3] }, options)).frameList;
						outcome.sunWaitList.push({ kind: kind, name: name + " interval 3 " + mode, differenceList: interval.map((pixels, index) => countDifferent(pixels, drawn[[0, 0, 0, 3, 3][index]])) });
					}
				}
				outcome.sunWaitList.push({ kind: kind, name: name + " 움직임", changeList: readChanges(drawn) });
			}
		}

		// 점광과 스포트라이트의 걸음. (point, spot, filler 의 켬과 자리)
		const localStart = { point: [-0.9, 0.7, 1.6], spot: [0.9, 0.5, 2.2], spotDirection: [-0.35, -0.2, -1], isPointCast: true, isSpotCast: true, hasFiller: false, resolution: 512, tileResolution: 256 };
		const localStepList = [
			{},
			{ point: [-0.2, 1.1, 1.4] },
			{},
			{ spot: [0.2, -0.8, 2], spotDirection: [-0.1, 0.4, -1] },
			{ hasFiller: true },
			{ isSpotCast: false },
			{ isSpotCast: true, isPointCast: false },
			{ resolution: 256, tileResolution: 128 },
			{ isPointCast: true, hasFiller: false },
			{ tileResolution: 32 },
		];
		const createLights = (state) => {
			const lights = state.hasFiller ? [{ position: [0, 0, 3], color: [1, 1, 1], intensity: 0.05, range: 8, castsShadow: false }] : [];
			lights.push({ position: state.point, color: [1, 0.6, 0.4], intensity: 1.2, range: 8, castsShadow: state.isPointCast });
			lights.push({ position: state.spot, direction: state.spotDirection, innerConeAngle: 0.5, outerConeAngle: 0.7, color: [0.4, 0.7, 1], intensity: 1.6, range: 8, castsShadow: state.isSpotCast });
			return lights;
		};
		const readLightHolder = (kind) => isMeshKind(kind) ? toonRenderer.getLightSet() : readSkinnedRenderer(kind).getLightEnvironment();
		// 걸음을 차례로 그리기. (runSun 과 같은 꼴, options.isLightFixed 면 셰이딩의 빛은 처음 자리에 두고 아틀라스의 빛만 옮긴다)
		const runLocal = (kind, mode, stepList, options = {}) => {
			const isRelative = options.isRelative === true;
			setSunColor(kind, 0);
			if (isMeshKind(kind)) {
				prepareQueue(kind, true);
			}
			const lightHolder = readLightHolder(kind);
			const state = Object.assign({}, localStart);
			const createAtlas = () => {
				const createdAtlas = new ShadowAtlas(gl, state.resolution, state.tileResolution);
				if (options.updateMode !== undefined) {
					createdAtlas.setUpdateMode(options.updateMode[0], options.updateMode[1]);
				}
				return createdAtlas;
			};
			lightHolder.setPointLights(createLights(state));
			let shadowAtlas = createAtlas();
			if (mode === "once") {
				receiveLocal(kind, shadowAtlas, options.isEnvironment === true);
			}
			const frameList = [];
			stepList.forEach((step, index) => {
				Object.assign(state, step);
				if (mode === "fresh") {
					shadowAtlas.destroy();
					shadowAtlas = createAtlas();
				}
				else if (step.resolution !== undefined || step.tileResolution !== undefined) {
					shadowAtlas.setResolution(state.resolution, state.tileResolution);
				}
				if (options.isLightFixed !== true) {
					lightHolder.setPointLights(createLights(state));
				}
				shadowAtlas.updateLights(options.isLightFixed === true ? createLights(state) : lightHolder.getPointLights());
				const isCast = options.castList === undefined || options.castList[index];
				if (isCast && options.isCastAfter !== true) {
					castLocal(kind, isRelative, shadowAtlas);
				}
				if (mode !== "once") {
					receiveLocal(kind, shadowAtlas, options.isEnvironment === true);
				}
				frameList.push(drawReceivers(kind, isRelative));
				if (isCast && options.isCastAfter === true) {
					castLocal(kind, isRelative, shadowAtlas);
				}
			});
			const countList = [];
			if (mode === "once" && options.isCounted === true) {
				for (const isRepeated of [false, false, true, false]) {
					callCount = 0;
					if (isRepeated) {
						shadowAtlas.updateLights(lightHolder.getPointLights());
					}
					castLocal(kind, isRelative, shadowAtlas);
					drawReceivers(kind, isRelative);
					countList.push(callCount);
				}
				countList.shift(); // 마지막 걸음 바로 뒤의 프레임은 세지 않는다. (그 걸음이 바꾼 것이 남아 있다)
			}
			receiveLocal(kind, null, false);
			shadowAtlas.destroy();
			lightHolder.setPointLights([]);
			return { frameList: frameList, countList: countList };
		};
		for (const kind of ["toon", "lit", "pbr"]) {
			const variantList = [["월드", {}], ["카메라 상대", { isRelative: true }]];
			if (isMeshKind(kind)) {
				variantList.push(["장면 빛", { isEnvironment: true }], ["매 프레임", { updateMode: [ShadowUpdateMode.everyFrame, 1] }]);
			}
			for (const [name, options] of variantList) {
				const once = runLocal(kind, "once", localStepList, Object.assign({ isCounted: true }, options));
				const reset = runLocal(kind, "reset", localStepList, options);
				const fresh = runLocal(kind, "fresh", localStepList, options);
				outcome.localList.push({ kind: kind, name: name, resetDifference: compareFrames(once.frameList, reset.frameList), freshDifference: compareFrames(once.frameList, fresh.frameList), changeList: readChanges(fresh.frameList), countList: once.countList });
			}
			// 깊이를 다시 그리지 않은 프레임. (셰이딩의 빛은 그대로 두고 아틀라스의 빛만 옮긴다)
			const moveStepList = [{}, { point: [-0.2, 1.1, 1.4] }, { spot: [0.2, -0.8, 2], spotDirection: [-0.1, 0.4, -1] }, { point: [0.6, -0.4, 1.8] }, { spot: [-0.4, 0.4, 2.4] }];
			for (const [name, options] of [["월드", { isLightFixed: true }], ["카메라 상대", { isLightFixed: true, isRelative: true }]]) {
				const drawn = runLocal(kind, "fresh", moveStepList, options).frameList;
				for (const mode of ["once", "reset"]) {
					const skipped = runLocal(kind, mode, moveStepList, Object.assign({ castList: [true, false, false, true, false] }, options)).frameList;
					outcome.localWaitList.push({ kind: kind, name: name + " 건너뜀 " + mode, differenceList: skipped.map((pixels, index) => countDifferent(pixels, drawn[[0, 0, 0, 3, 3][index]])) });
					const after = runLocal(kind, mode, moveStepList, Object.assign({ isCastAfter: true }, options)).frameList;
					outcome.localWaitList.push({ kind: kind, name: name + " 그린 뒤 드리움 " + mode, differenceList: after.slice(1).map((pixels, index) => countDifferent(pixels, drawn[index])) });
					if (isMeshKind(kind)) {
						const interval = runLocal(kind, mode, moveStepList, Object.assign({ updateMode: [ShadowUpdateMode.interval, 3] }, options)).frameList;
						outcome.localWaitList.push({ kind: kind, name: name + " interval 3 " + mode, differenceList: interval.map((pixels, index) => countDifferent(pixels, drawn[[0, 0, 0, 3, 3][index]])) });
					}
				}
				outcome.localWaitList.push({ kind: kind, name: name + " 움직임", changeList: readChanges(drawn) });
			}
			// 빛 목록만 바뀌고 자리는 그대로인 프레임은 깊이를 다시 그리지 않아도 맞는 빛에 붙는다. (드리우지 않는 빛을 끼움, 스포트라이트를 뺌, 모두 뺌)
			const listStepList = [{}, { hasFiller: true }, { isSpotCast: false }, { isPointCast: false }];
			const listDrawn = runLocal(kind, "fresh", listStepList).frameList;
			for (const mode of ["once", "reset"]) {
				const kept = runLocal(kind, mode, listStepList, { castList: [true, false, false, false] }).frameList;
				outcome.localWaitList.push({ kind: kind, name: "빛 목록만 " + mode, differenceList: compareFrames(kept, listDrawn) });
			}
			if (isMeshKind(kind)) {
				// 칸 나눔이 바뀌면 interval 이어도 바로 다시 그린다.
				const layoutStepList = [{}, { isPointCast: false }, { isPointCast: true }];
				const interval = runLocal(kind, "once", layoutStepList, { updateMode: [ShadowUpdateMode.interval, 100] }).frameList;
				outcome.localWaitList.push({ kind: kind, name: "interval 100 칸 나눔", differenceList: compareFrames(interval, runLocal(kind, "fresh", layoutStepList).frameList) });
				// 깊이를 한 번도 그리지 않은 아틀라스의 칸 크기만 바꿔도 따라간다.
				const tileStepList = [{}, { tileResolution: 64 }];
				const late = runLocal(kind, "once", tileStepList, { castList: [false, true] }).frameList;
				outcome.localWaitList.push({ kind: kind, name: "그리기 전의 칸 크기", differenceList: [countDifferent(late[1], runLocal(kind, "fresh", tileStepList).frameList[1])] });
			}
		}

		// 드리우개를 구운 뒤(움직이지 않은 지 30 프레임) 빛이 움직였다 멈추는 차례. (onChange 를 한 번 건 화면이 everyFrame 을 다시 건 화면과 같다)
		const stillStepList = new Array(36).fill({});
		const everyFrame = { updateMode: [ShadowUpdateMode.everyFrame, 1] };
		const bakedSunStepList = [...stillStepList, { direction: [-0.35, -0.25, -1] }, {}, {}, { focus: [2.7, 0.4, 0] }, { characterResolution: 128 }, {}, { characterCenter: [0.8, 0.5, 0.1] }];
		const bakedLocalStepList = [...stillStepList, { point: [-0.2, 1.1, 1.4] }, {}, {}, { isSpotCast: false }, { isSpotCast: true }, {}, { hasFiller: true }];
		outcome.bakedList = [
			{ name: "해", differenceList: compareFrames(runSun("toon", "once", bakedSunStepList).frameList, runSun("toon", "reset", bakedSunStepList, everyFrame).frameList) },
			{ name: "점광", differenceList: compareFrames(runLocal("toon", "once", bakedLocalStepList).frameList, runLocal("toon", "reset", bakedLocalStepList, everyFrame).frameList) },
		];

		// 판을 먼저 걸고 캐릭터 칸을 켠 뒤 미리 지으면 첫 프레임이 링크하지 않는다.
		const prewarmRenderer = new ToonRenderer(gl);
		const prewarmShadowMap = new ShadowMap(gl, 256);
		prewarmRenderer.setShadow(prewarmShadowMap, 0.8);
		prewarmShadowMap.setCharacterShadowEnabled(true);
		prewarmShadowMap.setCharacterResolution(256);
		queue.clear();
		queue.addMesh(boxMesh, identity, { hasOutline: false });
		await prewarmRenderer.prewarmDrawQueue(queue).wait();
		let linkCount = 0;
		const countedLinkProgram = gl.linkProgram;
		gl.linkProgram = (program) => {
			linkCount += 1;
			return countedLinkProgram(program);
		};
		queue.drawShadows(prewarmRenderer, prewarmShadowMap);
		queue.draw(prewarmRenderer, camera);
		gl.linkProgram = countedLinkProgram;
		outcome.prewarmLinkCount = linkCount;
		prewarmShadowMap.destroy();
		prewarmRenderer.destroy();

		// 뒤에서 비춘 얇은 상자. (앞면이 다 그늘인지, 빛을 돌린 뒤 다시 걸지 않는다)
		setSunColor("toon", 1);
		toonRenderer.setCameraRelativeRendering(false);
		const boxShadowMap = new ShadowMap(gl, 1024);
		boxShadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.5, -1, -0.4), 1.5, 0.5, 20);
		toonRenderer.setShadow(boxShadowMap, 1);
		boxShadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, 0, 1), 1.5, 0.5, 20);
		queue.clear();
		queue.addMesh(boxMesh, identity, { hasOutline: false, material: readMaterial });
		queue.drawShadows(toonRenderer, boxShadowMap);
		const frontCamera = new Camera3D(); // 가운데에서 보아 상자의 옆면이 보이지 않는다.
		frontCamera.setPerspective(0.6, 0.1, 30);
		frontCamera.setAspectRatio(width / height);
		frontCamera.lookAt(Vector3.create(0, 0, 6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		gl.viewport(0, 0, width, height);
		gl.clearColor(0, 0, 1, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		queue.draw(toonRenderer, frontCamera);
		const boxPixels = new Uint8Array(width * height * 4);
		gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, boxPixels);
		outcome.box = { bodyCount: 0, darkCount: 0 };
		for (let index = 0; index < boxPixels.length; index += 4) {
			const isBody = !(boxPixels[index] === 0 && boxPixels[index + 1] === 0 && boxPixels[index + 2] === 255);
			outcome.box.bodyCount += isBody ? 1 : 0;
			outcome.box.darkCount += isBody && boxPixels[index] < 8 ? 1 : 0;
		}
		toonRenderer.setShadow(null);
		boxShadowMap.destroy();
		outcome.error = gl.getError();
		return outcome;
	});
}
finally {
	await browser.close();
	server.close();
}

checkEqual(consoleErrorList.length, 0, "콘솔 오류 " + consoleErrorList.join("; "));
checkEqual(result.error, 0, "GL 오류");
const isAllZero = (list) => list.every((value) => value === 0);
// 1. 한 번 건 화면이 다시 건 화면, 새로 지어 건 화면과 같다.
for (const [title, list] of [["해", result.sunList], ["점광", result.localList]]) {
	for (const entry of list) {
		const name = title + " " + entry.kind + " " + entry.name;
		check(isAllZero(entry.resetDifference), name + ": 한 번 건 화면이 프레임마다 다시 건 화면과 같음 (다른 화소 " + entry.resetDifference.join(", ") + ")");
		check(isAllZero(entry.freshDifference), name + ": 한 번 건 화면이 판을 새로 지어 건 화면과 같음 (다른 화소 " + entry.freshDifference.join(", ") + ")");
		check(entry.countList.every((count) => count === entry.countList[0]) && entry.countList[0] > 0, name + ": 바뀐 것이 없는 프레임의 GL 부름 수가 그대로 (" + entry.countList.join(", ") + ")");
	}
}
// 걸음이 화면을 바꾸는지. (차이를 볼 수 있는 시험인지, 그대로인 걸음은 화면도 그대로)
// - 해: 스킨 렌더러의 장면 칸은 ShadowMap.setBias 를 읽지 않아 치우침 걸음을 빼고, 빛 각반지름은 PCSS 에서만 본다.
for (const entry of result.sunList) {
	const isMesh = entry.kind === "toon" || entry.kind === "lit";
	const changedList = [1, 3, 4, ...(isMesh ? [5] : []), 6, 7, 8, 9, 10, ...(entry.name === "PCSS" ? [11] : []), 12];
	for (const step of changedList) {
		check(entry.changeList[step - 1] > 20, "해 " + entry.kind + " " + entry.name + ": 걸음 " + step + " 이 화면을 바꿈 (" + entry.changeList.join(", ") + ")");
	}
	checkEqual(entry.changeList[1], 0, "해 " + entry.kind + " " + entry.name + ": 그대로인 걸음은 화면도 그대로");
}
for (const entry of result.localList) {
	for (const step of [1, 3, 5, 6, 7, 8, 9]) {
		check(entry.changeList[step - 1] > 20, "점광 " + entry.kind + " " + entry.name + ": 걸음 " + step + " 이 화면을 바꿈 (" + entry.changeList.join(", ") + ")");
	}
	checkEqual(entry.changeList[1], 0, "점광 " + entry.kind + " " + entry.name + ": 그대로인 걸음은 화면도 그대로");
}
// 2. 깊이를 다시 그리지 않은 프레임.
for (const [title, list] of [["해", result.sunWaitList], ["점광", result.localWaitList]]) {
	for (const entry of list) {
		if (entry.differenceList !== undefined) {
			check(isAllZero(entry.differenceList), title + " " + entry.kind + " " + entry.name + ": 깊이를 그린 때의 빛으로 받음 (다른 화소 " + entry.differenceList.join(", ") + ")");
		}
		else {
			check(entry.changeList.every((count) => count > 20), title + " " + entry.kind + " " + entry.name + " 이 화면을 바꿈 (" + entry.changeList.join(", ") + ")");
		}
	}
}
// 3. 구운 판.
for (const entry of result.bakedList) {
	check(isAllZero(entry.differenceList), entry.name + ": 드리우개를 구운 뒤 빛이 움직여도 매 프레임 그린 화면과 같음 (다른 화소 " + entry.differenceList.join(", ") + ")");
}
checkEqual(result.prewarmLinkCount, 0, "판을 먼저 걸고 캐릭터 칸을 켠 뒤 미리 지은 첫 프레임의 링크 수");
// 4. 뒤에서 비춘 상자.
check(result.box.bodyCount > 700 && result.box.darkCount === result.box.bodyCount, "뒤에서 비춘 상자의 앞면이 다 그늘 (" + result.box.darkCount + " / " + result.box.bodyCount + ")");
console.log("탐침 상자 " + JSON.stringify(result.box));
for (const entry of [...result.sunList, ...result.localList]) {
	console.log("탐침 " + entry.kind + " " + entry.name + " 걸음마다 바뀐 화소 " + entry.changeList.join(" ") + " | GL 부름 " + entry.countList.join(" "));
}
finish("한 번 건 그림자 판 따라가기 크롬 시험");

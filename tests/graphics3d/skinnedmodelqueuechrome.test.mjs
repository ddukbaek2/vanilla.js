//==============================================================================
// 공통 그리기 길로 그리는 스킨 모형(ToonRenderer.drawSkinnedModel, DrawQueue3D.addSkinnedModel) 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/skinnedmodelqueuechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 320 x 240 판에 그린다. 모형은 testdata/skinnedqueue.glb(buildskinnedqueueglb.mjs)이고 자세는 평행 이동(자리가 2 의 거듭제곱이라 셈이 딱 떨어진다)과 돌림 둘이다.
// - 갈래마다 두 번 그린다. 한 번은 스킨 모형을 줄에 담아서, 한 번은 같은 자세를 CPU 에서 구운 보통 모형(createMesh)을 같은 재질과 같은 꼴로 담아서. 두 화면이 같아야 한다. (채널 차이 1 까지)
//   그래서 보통 모형이 받는 것을 스킨 모형도 받는다. 갈래를 끈 화면과 다른 화소 수로 그 갈래가 정말 걸렸는지도 본다.
//   갈래: 재질 셋(파일의 Lit, Unlit, 툰), 드로어블마다의 재질(번호, 이름), 면 버리기, 비침과 더하기, 알파 문턱과 그 그림자, 디졸브, LOD 페이드, 안개, 라이트맵, 라이트 프로브, 환경광과 환경 반사, 반사 프로브,
//   해 그림자(PCF, PCSS), 점광과 그 그림자, 캐릭터 그림자 칸, 그림자 꿰뚫음, 스텐실, 카메라 상대, 틴트와 빛남과 색 배와 UV 옮김, 재질 셰이더 조각, 모프, 화면 공간 바깥선, 모서리 어둠, 깊이 림, HDR 후처리, 가짜 그림자.
// - 기능끼리 같이: 거울 바닥 위에서 화면 공간 반사, 깊이 림, 모서리 어둠, 화면 공간 바깥선, 캐릭터 그림자, 디졸브를 함께 켜도 저마다 걸리고, 모두 녹으면 몸, 비친 모습, 선, 어둠, 그림자가 하나도 남지 않는다.
// - 색 공간: 파일의 sRGB 188 회색이 바탕빛 1 에서 감마와 선형 색 공간 모두 188 로 나온다.
// - 선 번호: 주지 않으면 드로어블이 한 번호를 같이 쓰고, 드로어블마다 주면 갈린다. 프로브: 주지 않으면 드로어블이 모두 모형 전체의 가운데에서 고른다.
// - 바로 그리기: drawSkinnedModel 의 화면이 줄에 담아 그린 화면과 같고, 그림자 패스에서 비치는 드로어블과 드리우지 않는 재질을 건너뛴다.
// - 옛 렌더러(SkinnedModelRenderer)의 화면은 공통 길로 그린 앞뒤가 바이트까지 같다. GL 오류가 없다. 모형을 지운 뒤 GL 객체가 남지 않는다.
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html", ".glb": "model/gltf-binary" };
const isSaving = process.argv.includes("--save"); // 갈래마다의 화면을 <임시 폴더>/skinnedmodelqueue 에 쓴다. (눈으로 볼 때)

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>skinnedmodelqueue</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
		if (message.type() === "error" && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async (isSavingImages) => {
		const { SkinnedModel, SkinnedModelRenderer, ToonRenderer, DrawQueue3D, MeshBuilder, createBoxGeometry, LitMaterial, UnlitMaterial, ToonMaterial, ToonBlendMode, ToonDissolveMode, CullMode, ShadowMap, ShadowAtlas, ShadowFilter, StencilState, StencilOperation, CompareFunction, ScreenOutline, PostProcessStack, Camera3D, ColorSpace, EnvironmentMap, HdrImage, IndirectMode, Lightmap, LightProbeGroup, ReflectionProbeGroup, SphericalHarmonics, Quaternion, Matrix4, Vector3 } = await import("/import.js");
		const width = 320;
		const height = 240;
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, stencil: true, preserveDrawingBuffer: true });
		gl.getExtension("EXT_color_buffer_float");
		const outcome = { caseList: [], images: {} };

		// 그릴 판. (RGBA8 과 깊이와 스텐실)
		const framebuffer = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		for (const [format, attachment] of [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]]) {
			const renderbuffer = gl.createRenderbuffer();
			gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
			gl.renderbufferStorage(gl.RENDERBUFFER, format, width, height);
			gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, renderbuffer);
		}
		const bindTarget = () => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0.125, 0.25, 0.375, 1);
			gl.clearStencil(0);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
		};
		const readTarget = () => {
			const pixels = new Uint8Array(width * height * 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const readLargestDifference = (first, second) => first.reduce((largest, value, index) => index % 4 === 3 ? largest : Math.max(largest, Math.abs(value - second[index])), 0);
		const countDifferent = (first, second, tolerance) => {
			let count = 0;
			for (let offset = 0; offset < first.length; offset += 4) {
				if (Math.max(Math.abs(first[offset] - second[offset]), Math.abs(first[offset + 1] - second[offset + 1]), Math.abs(first[offset + 2] - second[offset + 2])) > tolerance) {
					count += 1;
				}
			}
			return count;
		};
		const saveImage = (name, pixels) => {
			if (!isSavingImages) {
				return;
			}
			const imageCanvas = document.createElement("canvas");
			imageCanvas.width = width;
			imageCanvas.height = height;
			const context = imageCanvas.getContext("2d");
			const imageData = context.createImageData(width, height);
			for (let row = 0; row < height; ++row) {
				imageData.data.set(pixels.subarray((height - 1 - row) * width * 4, (height - row) * width * 4), row * width * 4);
			}
			for (let offset = 3; offset < imageData.data.length; offset += 4) {
				imageData.data[offset] = 255;
			}
			context.putImageData(imageData, 0, 0);
			outcome.images[name] = imageCanvas.toDataURL("image/png");
		};

		// 모형과 자세. (노드: 0 Root, 1 Body, 2 JointA, 3 JointB, 4 Badge, 5 BackPlate)
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const loadModel = async () => await SkinnedModel.loadFromUrl(gl, "/tests/graphics3d/testdata/skinnedqueue.glb", skinnedRenderer);
		const model = await loadModel();
		const applyPose = (posedModel, pose) => {
			const values = [];
			posedModel.getNodeList().forEach((node, nodeIndex) => {
				const translation = node.baseTranslation.slice();
				let rotation = node.baseRotation;
				const change = pose[nodeIndex];
				if (change !== undefined) {
					translation.forEach((value, axis) => {
						translation[axis] = value + change.translation[axis];
					});
					rotation = change.rotation !== undefined ? change.rotation : rotation;
				}
				values.push(...translation, rotation.x, rotation.y, rotation.z, rotation.w, ...node.baseScale);
			});
			posedModel.applyPose(values);
		};
		const SHIFTED_POSE = { 2: { translation: [0.125, 0, 0.25] }, 3: { translation: [0.25, 0.25, 0] }, 4: { translation: [0, 0.125, 0.25] }, 5: { translation: [-0.125, 0, 0.25] } };
		const TURNED_POSE = { 2: { translation: [0, 0, 0], rotation: Quaternion.createFromEuler(0, 0.5, 0.125) }, 3: { translation: [0, 0, 0], rotation: Quaternion.createFromEuler(0.25, 0.75, -0.5) }, 4: { translation: [0, 0, 0], rotation: Quaternion.createFromEuler(0, 0.5, 0) } };
		applyPose(model, SHIFTED_POSE);
		const modelMatrix = Matrix4.createTranslation(0.25, 0, -0.5);

		// 같은 자세를 CPU 에서 구운 보통 모형. (꼭짓점마다 흰색, 빛남 없음, 무늬 0)
		const createBakedMesh = (renderer, bakedModel, drawable) => {
			const { positions, normals, joints, weights, textureCoordinates, secondTextureCoordinates, indices } = drawable.meshDescription;
			const jointMatrices = bakedModel.getSkinList()[drawable.skinIndex].jointMatrixArray;
			const vertexCount = positions.length / 3;
			const vertexData = new Float32Array(vertexCount * 15);
			for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
				const position = Array.from(positions.subarray(vertexIndex * 3, vertexIndex * 3 + 3));
				const normal = Array.from(normals.subarray(vertexIndex * 3, vertexIndex * 3 + 3));
				drawable.morphTargetList.forEach((morphTarget, targetIndex) => {
					for (let axis = 0; axis < 3; ++axis) {
						position[axis] += drawable.morphWeights[targetIndex] * morphTarget.positionDeltas[vertexIndex * 3 + axis];
					}
				});
				const skinMatrix = Matrix4.createIdentity();
				const elements = new Float64Array(16);
				for (let slotIndex = 0; slotIndex < 4; ++slotIndex) {
					for (let elementIndex = 0; elementIndex < 16; ++elementIndex) {
						elements[elementIndex] += weights[vertexIndex * 4 + slotIndex] * jointMatrices[joints[vertexIndex * 4 + slotIndex] * 16 + elementIndex];
					}
				}
				skinMatrix.getElements().set(elements);
				const normalElements = Matrix4.createInverse(skinMatrix).getElements();
				const bakedNormal = [0, 1, 2].map((axis) => normalElements[axis * 4] * normal[0] + normalElements[axis * 4 + 1] * normal[1] + normalElements[axis * 4 + 2] * normal[2]);
				const length = Math.hypot(...bakedNormal);
				const bakedPosition = [0, 1, 2].map((axis) => elements[axis] * position[0] + elements[4 + axis] * position[1] + elements[8 + axis] * position[2] + elements[12 + axis]);
				vertexData.set([...bakedPosition, ...bakedNormal.map((value) => value / length), 1, 1, 1, 0, 0, 0, 0, 0, 0], vertexIndex * 15);
			}
			const indexData = indices !== null ? new Uint32Array(indices) : new Uint32Array(vertexCount).map((value, index) => index);
			return renderer.createMesh({ vertexData, indexData, uvData: textureCoordinates, uv1Data: secondTextureCoordinates });
		};

		// 색 공간마다 렌더러와 구운 모형과 땅.
		const createStage = (colorSpace) => {
			const renderer = new ToonRenderer(gl, { colorSpace });
			const builder = new MeshBuilder();
			builder.addPart(createBoxGeometry(6, 0.25, 6), Matrix4.createTranslation(0, -0.125, 0), "#8090a0", { hasOutline: false });
			return { renderer, floorMesh: renderer.createMesh(builder.readArrays()), bakedMeshList: model.getDrawableList().map((drawable) => createBakedMesh(renderer, model, drawable)) };
		};
		const gammaStage = createStage(ColorSpace.gamma);
		const linearStage = createStage(ColorSpace.linear);
		const eye = [1.5, 2, 4];
		const viewMatrix = Matrix4.createLookAt(Vector3.create(...eye), Vector3.create(0.125, 0.75, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.75, width / height, 0.125, 32);
		const resetLight = (renderer) => {
			renderer.setLight([-0.5, -1, -0.625], [1, 0.9375, 0.875], [0.375, 0.4375, 0.5], [0.1875, 0.1875, 0.125]);
		};
		resetLight(gammaStage.renderer);
		resetLight(linearStage.renderer);

		// 장면 하나 그리기. (isSkinned 면 스킨 모형을 담고, 아니면 구운 모형을 드로어블마다 같은 재질과 꼴로 담는다)
		const drawScene = (scene, isSkinned) => {
			const stage = scene.stage !== undefined ? scene.stage : gammaStage;
			const renderer = stage.renderer;
			const queue = new DrawQueue3D();
			const options = scene.options !== undefined ? scene.options : {};
			const drawableOptionsList = scene.drawableOptionsList !== undefined ? scene.drawableOptionsList : [];
			const drawnModel = scene.model !== undefined ? scene.model : model;
			const bakedMeshList = scene.bakedMeshList !== undefined ? scene.bakedMeshList : stage.bakedMeshList;
			const matrix = scene.modelMatrix !== undefined ? scene.modelMatrix : modelMatrix;
			queue.addMesh(stage.floorMesh, scene.floorMatrix !== undefined ? scene.floorMatrix : Matrix4.createIdentity(), Object.assign({ lineId: 1 }, scene.floorOptions));
			if (isSkinned && scene.isModelHidden !== true) {
				queue.addSkinnedModel(drawnModel, matrix, options, drawableOptionsList);
			}
			else if (scene.isModelHidden !== true) {
				const boundingSphere = drawnModel.getBoundingSphere();
				const center = matrix.transformPoint(...boundingSphere.center);
				drawnModel.getDrawableList().forEach((drawable, drawableIndex) => {
					const name = drawnModel.getNodeList()[drawable.nodeIndex].name;
					const match = drawableOptionsList.filter((entry) => [drawableIndex, drawable.materialName, name].includes(entry.drawable)).pop();
					const drawableOptions = Object.assign({ lineId: 2, probeAnchor: [center.x, center.y, center.z] }, options, match !== undefined ? match.options : {});
					if (drawableOptions.material === undefined || drawableOptions.material === null) {
						drawableOptions.material = drawable.material;
					}
					queue.addMesh(bakedMeshList[drawableIndex], matrix, drawableOptions);
				});
			}
			if (scene.shadowMap !== undefined) {
				queue.drawShadows(renderer, scene.shadowMap);
			}
			if (scene.shadowAtlas !== undefined) {
				queue.drawLocalShadows(renderer, scene.shadowAtlas);
			}
			if (scene.screenOutline !== undefined) {
				queue.setScreenOutline(scene.screenOutline);
			}
			if (scene.postProcess !== undefined) {
				queue.setPostProcess(scene.postProcess);
				bindTarget();
				scene.postProcess.begin([0.125, 0.25, 0.375]);
				queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
				scene.postProcess.end(framebuffer, [0, 0, width, height]);
				return readTarget();
			}
			bindTarget();
			if (scene.camera !== undefined) {
				queue.draw(renderer, scene.camera);
			}
			else {
				queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			}
			return readTarget();
		};

		// 갈래 하나. (켠 화면의 두 길이 같은지, 끈 화면과 얼마나 다른지)
		const addCase = (name, scene, plainPixels) => {
			const skinnedPixels = drawScene(scene, true);
			const bakedPixels = drawScene(scene, false);
			saveImage(name, skinnedPixels);
			outcome.caseList.push({ name, difference: readLargestDifference(skinnedPixels, bakedPixels), differentCount: countDifferent(skinnedPixels, bakedPixels, 1), effectCount: countDifferent(skinnedPixels, plainPixels, 2) });
			return skinnedPixels;
		};
		const { renderer } = gammaStage;
		const lightSet = renderer.getLightSet();
		const lightEnvironment = lightSet.getLightEnvironment();
		const materialList = model.getDrawableList().map((drawable) => drawable.material);
		const [clothMaterial, metalMaterial, grayMaterial] = materialList;
		materialList.forEach((material) => material.setCullMode(CullMode.off)); // 파일에 doubleSided 가 없어 한 면이다. 뒤를 보는 판까지 보게 양면으로 둔다. (파일의 재질 칸은 skinnedmodelmaterialchrome 이 본다)

		// 1. 재질.
		bindTarget();
		const emptyPixels = readTarget();
		const plainPixels = addCase("파일의 재질", {}, emptyPixels);
		const litMaterial = new LitMaterial({ name: "lit", baseColorFactor: [0.25, 0.5, 0.125], roughnessFactor: 0.5 });
		const unlitMaterial = new UnlitMaterial({ name: "unlit", baseColorFactor: [0.75, 0.25, 0.125] });
		const toonMaterial = new ToonMaterial({ name: "toon" });
		const checkerData = new Uint8Array(4 * 4 * 4);
		for (let index = 0; index < 16; ++index) {
			checkerData.set((index + (index >> 2)) % 2 === 0 ? [250, 200, 90, 255] : [60, 90, 200, 0], index * 4);
		}
		const checkerTexture = renderer.createTexture({ width: 4, height: 4, data: checkerData }, { isMipmapped: false, isFiltered: false, isColorData: true });
		addCase("Lit 재질", { options: { material: litMaterial } }, plainPixels);
		addCase("Unlit 재질", { options: { material: unlitMaterial } }, plainPixels);
		addCase("툰 재질", { options: { material: toonMaterial, baseColorTexture: checkerTexture } }, plainPixels);
		const indexPixels = addCase("드로어블 번호로 재질", { drawableOptionsList: [{ drawable: 0, options: { material: unlitMaterial } }, { drawable: 2, options: { material: toonMaterial, tintColor: [1, 0.5, 0, 1] } }] }, plainPixels);
		const namePixels = addCase("드로어블 이름으로 재질", { drawableOptionsList: [{ drawable: "Cloth", options: { material: unlitMaterial } }, { drawable: "Badge", options: { material: toonMaterial, tintColor: [1, 0.5, 0, 1] } }] }, plainPixels);
		outcome.isNameSame = countDifferent(indexPixels, namePixels, 0) === 0;
		// 모형 전체의 꼴 위에 드로어블마다의 꼴이 준 칸만 덮고, 맞는 것이 여럿이면 뒤 것이다. 노드 Body 는 드로어블 둘, 재질 Metal 은 드로어블 둘(Body 의 둘째와 BackPlate)이다.
		const mergedPixels = drawScene({ options: { material: unlitMaterial, tintColor: [0.5, 1, 1, 1] }, drawableOptionsList: [{ drawable: "Body", options: { tintColor: [1, 1, 0.5, 1] } }, { drawable: "Metal", options: { material: litMaterial } }] }, true);
		const listedPixels = drawScene({ options: { material: unlitMaterial, tintColor: [0.5, 1, 1, 1] }, drawableOptionsList: [{ drawable: 0, options: { material: unlitMaterial, tintColor: [1, 1, 0.5, 1] } }, { drawable: 1, options: { material: litMaterial, tintColor: [0.5, 1, 1, 1] } }, { drawable: 3, options: { material: litMaterial, tintColor: [0.5, 1, 1, 1] } }] }, true);
		outcome.isMergeSame = countDifferent(mergedPixels, listedPixels, 0) === 0;

		// 2. 재질의 상태.
		materialList.forEach((material) => material.setCullMode(CullMode.back));
		addCase("면 버리기 뒷면", {}, plainPixels);
		materialList.forEach((material) => material.setCullMode(CullMode.front));
		addCase("면 버리기 앞면", {}, plainPixels);
		materialList.forEach((material) => material.setCullMode(CullMode.off));
		clothMaterial.setOpacity(0.5);
		addCase("비침", {}, plainPixels);
		clothMaterial.setOpacity(1);
		metalMaterial.setBlendMode(ToonBlendMode.additive);
		addCase("더하기", {}, plainPixels);
		metalMaterial.setBlendMode(null);
		addCase("꼴의 비침 (묶음, 깊이 먼저)", { options: { alpha: 0.5, group: "model", isDepthPrepassed: true } }, plainPixels);
		clothMaterial.setAlphaCutoff(0.5);
		const cutoutPixels = addCase("알파 문턱", {}, plainPixels);

		// 3. 해 그림자. (알파 문턱의 구멍이 그림자에도)
		const shadowMap = new ShadowMap(gl, 512);
		const sunDirection = Vector3.create(-0.5, -1, -0.625);
		shadowMap.updateLightMatrix(Vector3.create(0, 0.5, 0), sunDirection, 3, 0.5, 16);
		lightEnvironment.setShadowMap(shadowMap, 1);
		renderer.setShadow(shadowMap, 1);
		const cutoutShadowPixels = addCase("알파 문턱의 그림자", { shadowMap }, cutoutPixels);
		clothMaterial.setAlphaCutoff(0);
		const shadowPixels = addCase("해 그림자", { shadowMap }, plainPixels);
		outcome.cutoutShadowCount = countDifferent(cutoutShadowPixels, shadowPixels, 2);
		renderer.setShadowFilter(ShadowFilter.pcss16);
		addCase("해 그림자 PCSS", { shadowMap }, shadowPixels);
		renderer.setShadowFilter(ShadowFilter.pcf3x3);
		addCase("그림자 드리우지 않기", { shadowMap, options: { castsShadow: false } }, shadowPixels);
		addCase("그림자 받지 않기", { shadowMap, options: { receivesShadow: false } }, shadowPixels);
		addCase("그림자 꿰뚫음", { shadowMap, options: { shadowExtinction: 4 } }, shadowPixels);
		const characterMap = new ShadowMap(gl, 512);
		characterMap.setCharacterShadowEnabled(true);
		characterMap.setCharacterResolution(512);
		characterMap.updateLightMatrix(Vector3.create(0, 0.5, 0), sunDirection, 3, 0.5, 16);
		characterMap.fitCharacterLightMatrix([{ center: [0.25, 1, -0.25], radius: 1.75 }], sunDirection);
		renderer.setShadow(characterMap, 1);
		const uncastPixels = drawScene({ shadowMap: characterMap, options: { castsShadow: false } }, true);
		addCase("캐릭터 그림자 칸", { shadowMap: characterMap, options: { castsShadow: false, castsCharacterShadow: true, receivesCharacterShadow: true } }, uncastPixels);
		renderer.setShadow(null);

		// 4. 빛.
		renderer.setPointLights([{ position: [0.5, 1.5, 1.5], color: [1, 0.5, 0.25], intensity: 3, range: 4, castsShadow: true }]);
		const pointPixels = addCase("점광", {}, plainPixels);
		const shadowAtlas = new ShadowAtlas(gl, 1024, 256);
		shadowAtlas.updateLights(lightSet.getPointLights());
		renderer.setLocalShadows(shadowAtlas, 1);
		addCase("점광 그림자", { shadowAtlas }, pointPixels);
		renderer.setLocalShadows(null);
		renderer.setPointLights([]);
		lightEnvironment.setFog([0.75, 0.5, 0.25], 2, 6);
		addCase("안개", {}, plainPixels);
		lightEnvironment.clearFog();
		const environmentPixels = new Float32Array(16 * 8 * 4);
		for (let row = 0; row < 8; ++row) {
			for (let column = 0; column < 16; ++column) {
				environmentPixels.set([0.25 + column / 16, 0.25 + row / 8, 1.25 - column / 16, 1], (row * 16 + column) * 4);
			}
		}
		lightEnvironment.setIndirectMode(IndirectMode.hemisphere);
		lightEnvironment.setEnvironmentMap(EnvironmentMap.createFromHdrImage(gl, new HdrImage(16, 8, environmentPixels), { resolution: 32 }));
		const reflectionPixels = addCase("환경 반사", {}, plainPixels);
		lightEnvironment.setIndirectMode(IndirectMode.sphericalHarmonics);
		addCase("환경 바탕빛", {}, reflectionPixels);
		const reflectionProbes = new ReflectionProbeGroup(gl, { resolution: 16 });
		reflectionProbes.setProbeFaces(reflectionProbes.addProbe({ position: [0.5, 1, 0], minimum: [-4, -1, -4], maximum: [4, 4, 4], blendDistance: 0, isBoxProjected: true }), [[4, 0, 0, 1], [0, 4, 0, 1], [0, 0, 4, 1], [4, 4, 0, 1], [0, 4, 4, 1], [4, 0, 4, 1]].map((color) => new Float32Array(color)), 1);
		lightEnvironment.setReflectionProbes(reflectionProbes);
		addCase("반사 프로브", {}, reflectionPixels);
		lightEnvironment.setReflectionProbes(null);
		lightEnvironment.setIndirectMode(IndirectMode.hemisphere);
		lightEnvironment.setEnvironmentMap(null);
		// 프로브 여덟이 자리마다 빛이 달라 드로어블마다 제 자리에서 고르면 화면이 달라진다.
		const lightProbes = new LightProbeGroup({ minimum: [-1, 0, -1], maximum: [1, 2, 1], spacing: 2 });
		for (let probeIndex = 0; probeIndex < 8; ++probeIndex) {
			lightProbes.setProbeHarmonics(probeIndex, SphericalHarmonics.createFromFunction((direction) => [(probeIndex & 1) * 0.5 + 0.25 * (1 + direction[0]), (probeIndex >> 1 & 1) * 0.5 + 0.125, (probeIndex >> 2) * 0.5 + 0.125]));
		}
		lightEnvironment.setLightProbes(lightProbes);
		const probePixels = addCase("라이트 프로브", {}, plainPixels);
		const anchorSphere = model.getBoundingSphere();
		const anchor = modelMatrix.transformPoint(...anchorSphere.center);
		outcome.probe = {
			isModelCenter: countDifferent(probePixels, drawScene({ options: { probeAnchor: [anchor.x, anchor.y, anchor.z] } }, true), 0) === 0,
			movedCount: countDifferent(probePixels, drawScene({ options: { probeAnchor: [-1, 0, -1] } }, true), 2),
		};
		lightEnvironment.setLightProbes(null);
		const lightmapData = new Float32Array(8 * 4 * 4);
		for (let texel = 0; texel < 32; ++texel) {
			lightmapData.set([0.25 + (texel % 8) * 0.25, 2 - (texel % 8) * 0.25, 0.25 + (texel >> 3) * 0.5, 1], texel * 4);
		}
		lightEnvironment.setLightmaps([Lightmap.createFromPixels(gl, 8, 4, lightmapData)]);
		addCase("라이트맵", { options: { lightmapIndex: 0, lightmapScaleOffset: [0.75, 0.5, 0.125, 0.25] } }, plainPixels);
		lightEnvironment.setLightmaps([]);

		// 5. 그리기 꼴.
		addCase("LOD 페이드", { options: { lodFade: 0.5 } }, plainPixels);
		addCase("LOD 페이드 반대쪽", { shadowMap: undefined, options: { lodFade: -0.5 } }, plainPixels);
		addCase("틴트와 빛남과 색 배와 UV 옮김", { options: { tintColor: [1, 0.5, 0.25, 1], emissiveColor: [0, 0.25, 0.5], emissiveIntensity: 0.5, colorScale: 0.75, uvTransform: [0.125, 0.25, 2, 2] } }, plainPixels);
		addCase("틴트 섞기", { options: { tintColor: [1, 0, 0, 1], tintAmount: 0.5 } }, plainPixels);
		const dissolveOptions = { dissolveMode: ToonDissolveMode.uv, dissolveAmount: 0.5, dissolveOrigin: [0, 0], dissolveDirection: [1, 0] };
		const toonPixels = drawScene({ options: { material: toonMaterial } }, true);
		addCase("디졸브 (툰)", { options: Object.assign({ material: toonMaterial }, dissolveOptions) }, toonPixels);
		addCase("디졸브", { options: dissolveOptions }, plainPixels);
		addCase("가짜 그림자", { options: { material: toonMaterial, isFakeShadow: true, fakeShadowOffset: 0.25, fakeShadowColor: [0.5, 0.25, 0.25] } }, emptyPixels);
		const writeStencil = new StencilState({ reference: 5, passOperation: StencilOperation.replace });
		addCase("스텐실", { floorOptions: { renderQueue: 2100, stencilState: new StencilState({ reference: 5, compare: CompareFunction.equal }) }, options: { renderQueue: 1900, stencilState: writeStencil } }, plainPixels);
		grayMaterial.setStencilState(new StencilState({ reference: 0, compare: CompareFunction.notEqual }));
		addCase("재질의 스텐실", {}, plainPixels);
		grayMaterial.setStencilState(null);
		const chunkMaterial = new LitMaterial({ name: "chunk", uniformChunk: "uniform float stripeScale;\n", vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.x += 0.0625 * sign(vertex.localPosition.y - 0.75); }\n", surfaceChunk: "void applySurface(inout Surface surface) { surface.baseColor *= step(0.5, fract(surface.localPosition.y * stripeScale)); surface.emission.b += 0.25; }\n", lightChunk: "void applyLight(Surface surface, inout Lighting lighting) { lighting.direct *= 0.5; }\n" });
		const setStripeScale = (program, context) => context.uniform1f(program.getUniformLocation("stripeScale"), 4);
		const chunkPixels = drawScene({ options: { material: chunkMaterial, onBeforeDraw: setStripeScale } }, true);
		outcome.chunkCount = countDifferent(chunkPixels, plainPixels, 2);

		// 6. 모프와 돌린 자세. (구운 모형을 새로 짓는다)
		model.setMorphWeight("puff", 0.5);
		model.update(0);
		applyPose(model, SHIFTED_POSE);
		const morphedMeshList = model.getDrawableList().map((drawable) => createBakedMesh(renderer, model, drawable));
		addCase("모프", { bakedMeshList: morphedMeshList }, plainPixels);
		model.setMorphWeight("puff", 0);
		outcome.optionMorphCount = countDifferent(plainPixels, drawScene({ options: { morphWeights: [1] } }, true), 0);
		const turnedModel = model.createInstance();
		applyPose(turnedModel, TURNED_POSE);
		const turnedMeshList = turnedModel.getDrawableList().map((drawable) => createBakedMesh(renderer, turnedModel, drawable));
		addCase("돌린 자세", { model: turnedModel, bakedMeshList: turnedMeshList }, plainPixels);

		// 7. 화면 공간 바깥선과 후처리.
		const screenOutline = new ScreenOutline(gl);
		const outlinePixels = addCase("화면 공간 바깥선", { screenOutline }, plainPixels);
		addCase("바깥선 끄기", { screenOutline, options: { hasScreenOutline: false } }, outlinePixels);
		// 네모(Badge)를 상자의 앞면에 붙인 자세. (번호를 같이 쓰면 네모의 둘레에 선이 없고, 네모에 번호를 따로 주면 선이 생긴다)
		const badgeModel = model.createInstance();
		applyPose(badgeModel, { 4: { translation: [0, -0.75, 0.12890625] } });
		const splitPixels = drawScene({ model: badgeModel, screenOutline, options: { hasCreaseLine: false }, drawableOptionsList: [{ drawable: "Badge", options: { lineId: 9 } }] }, true);
		const sharedPixels = drawScene({ model: badgeModel, screenOutline, options: { hasCreaseLine: false } }, true);
		outcome.lineSplitCount = countDifferent(splitPixels, sharedPixels, 2);
		const postProcess = new PostProcessStack(gl, width, height, { depthBits: 24, useFloatColor: true, sampleCount: 1 });
		postProcess.setBloom(false, 0, 1, 2);
		renderer.setHdrOutput(true);
		const hdrPixels = addCase("HDR 후처리", { postProcess }, plainPixels);
		postProcess.setAmbientOcclusion(true, 1, 0.5);
		addCase("모서리 어둠", { postProcess }, hdrPixels);
		postProcess.setAmbientOcclusion(false);
		postProcess.setDepthRim({ isEnabled: true, color: [1, 1, 1], strength: 1, width: 4 });
		addCase("깊이 림", { postProcess }, hdrPixels);

		// 기능끼리 같이. (거울 바닥에 비치는 스킨 모형에 화면 공간 반사, 깊이 림, 모서리 어둠, 화면 공간 바깥선, 캐릭터 그림자, 디졸브를 함께, 재질은 드로어블마다 파일의 Lit, Unlit, 툰)
		{
			const mirrorMaterial = new LitMaterial({ name: "mirror", baseColorFactor: [0.05, 0.05, 0.1], roughnessFactor: 0 });
			const greenOutline = new ScreenOutline(gl);
			greenOutline.setColor([0, 1, 0, 1]);
			const enableEffects = (disabledName) => {
				postProcess.setAmbientOcclusion(disabledName !== "모서리 어둠", 1, 0.5);
				postProcess.setDepthRim({ isEnabled: disabledName !== "깊이 림", color: [1, 1, 1], strength: 1, width: 4 });
				postProcess.setScreenReflection({ isEnabled: disabledName !== "화면 공간 반사", resolutionScale: 1, maximumSteps: 64 });
				renderer.setShadow(disabledName !== "캐릭터 그림자" ? characterMap : null, 1);
			};
			const createScene = (dissolveAmount, disabledName = null) => {
				const options = { castsShadow: false, castsCharacterShadow: true, receivesCharacterShadow: true, dissolveMode: ToonDissolveMode.uv, dissolveAmount: disabledName === "디졸브" ? 0 : dissolveAmount, dissolveNoiseStrength: 0.5, dissolveNoiseScale: 6, dissolveColor: [1, 0.25, 0] };
				return {
					postProcess,
					shadowMap: characterMap,
					screenOutline: disabledName !== "화면 공간 바깥선" ? greenOutline : undefined,
					floorOptions: { material: mirrorMaterial, screenReflection: 1, receivesCharacterShadow: true },
					options,
					drawableOptionsList: [{ drawable: "Badge", options: { material: toonMaterial, hasOutline: false } }, { drawable: "BackPlate", options: { material: unlitMaterial } }],
				};
			};
			const drawCombined = (dissolveAmount, disabledName = null) => {
				enableEffects(disabledName);
				return drawScene(createScene(dissolveAmount, disabledName), true);
			};
			enableEffects(null);
			addCase("기능끼리 같이", createScene(0), hdrPixels);
			const combinedPixels = addCase("기능끼리 같이, 디졸브 0.5", createScene(0.5), hdrPixels);
			// 기능마다 끈 화면과 다른 화소. (함께 켜도 저마다 걸린다)
			const effectList = ["화면 공간 반사", "깊이 림", "모서리 어둠", "화면 공간 바깥선", "디졸브", "캐릭터 그림자"].map((name) => [name, countDifferent(combinedPixels, drawCombined(0.5, name), 2)]);
			// 거울에 비친 화소. (화면 공간 반사를 끈 화면과 다른 화소, 녹은 만큼 준다) 모두 녹으면 모형을 담지 않은 화면과 같다. (몸, 비친 모습, 선, 어둠, 림, 그림자가 남지 않는다)
			const mirroredList = [0, 0.5, 1].map((amount) => countDifferent(drawCombined(amount), drawCombined(amount, "화면 공간 반사"), 2));
			const goneCount = countDifferent(drawCombined(1), drawScene(Object.assign(createScene(0), { isModelHidden: true }), true), 0);
			outcome.combined = { effectList, mirroredList, goneCount };
			postProcess.setAmbientOcclusion(false);
			postProcess.setScreenReflection(null);
			renderer.setShadow(null);
		}
		postProcess.setDepthRim(null);
		renderer.setHdrOutput(false);

		// 8. 카메라 상대. (멀리 옮긴 장면이 가까운 장면과 같다)
		const farOffset = [4194304, 0, -4194304];
		const createCamera = (offset) => {
			const camera = new Camera3D();
			camera.setPerspective(0.75, 0.125, 32);
			camera.setAspectRatio(width / height);
			camera.lookAt(Vector3.create(eye[0] + offset[0], eye[1], eye[2] + offset[2]), Vector3.create(0.125 + offset[0], 0.75, offset[2]), Vector3.create(0, 1, 0));
			return camera;
		};
		const worldPixels = drawScene({ camera: createCamera([0, 0, 0]) }, true);
		renderer.setCameraRelativeRendering(true);
		const farPixels = drawScene({ camera: createCamera(farOffset), options: { worldOffset: farOffset }, floorOptions: { worldOffset: farOffset } }, true);
		const relativePixels = drawScene({ camera: createCamera([0, 0, 0]) }, true);
		renderer.setCameraRelativeRendering(false);
		outcome.relative = { difference: countDifferent(relativePixels, worldPixels, 2), farDifference: countDifferent(farPixels, relativePixels, 0), drawnCount: countDifferent(farPixels, emptyPixels, 2) };

		// 9. 색 공간. (해와 바탕빛을 바탕빛 1 로 두면 화면이 바탕색 그대로다)
		outcome.colorSpaceList = [["감마", gammaStage], ["선형", linearStage]].map(([name, stage]) => {
			stage.renderer.setLight([0, -1, 0], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
			bindTarget();
			stage.renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(-0.25, 1.625, 2), Vector3.create(-0.25, 1.625, 0), Vector3.create(0, 1, 0)), Matrix4.createOrthographic(-0.125, 0.125, -0.125, 0.125, 0.125, 8));
			stage.renderer.drawSkinnedModel(model, modelMatrix);
			stage.renderer.endFrame();
			const pixels = readTarget();
			resetLight(stage.renderer);
			const center = (120 * width + 160) * 4;
			return { name, color: Array.from(pixels.subarray(center, center + 3)) };
		});
		addCase("선형 색 공간", { stage: linearStage }, emptyPixels);

		// 10. 바로 그리기. (줄 없이, 화면이 같다)
		const queuePixels = drawScene({}, true);
		bindTarget();
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		renderer.drawMesh(gammaStage.floorMesh, Matrix4.createIdentity());
		renderer.drawSkinnedModel(model, modelMatrix);
		const statistics = Object.assign({}, renderer.getFrameStatistics());
		renderer.endFrame();
		const directPixels = readTarget();
		outcome.direct = { difference: countDifferent(directPixels, queuePixels, 0), drawnObjectCount: statistics.drawnObjectCount, drawCallCount: statistics.drawCallCount };
		// 그림자 패스. (비치는 Cloth 와 드리우지 않는 Gray 를 건너뛴다)
		clothMaterial.setOpacity(0.5);
		grayMaterial.setCastsShadow(false);
		renderer.beginShadowPass(shadowMap);
		renderer.drawSkinnedModel(model, modelMatrix);
		outcome.direct.shadowDrawCount = renderer.getFrameStatistics().drawCallCount - statistics.drawCallCount;
		renderer.endShadowPass();
		grayMaterial.setCastsShadow(true);
		clothMaterial.setOpacity(1);

		// 11. 거르기. (지금 자세의 경계 구로, 모형을 화면 밖으로 옮긴 자세면 그리지 않는다)
		const movedModel = model.createInstance();
		applyPose(movedModel, { 0: { translation: [64, 0, 0] } });
		bindTarget();
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		renderer.drawSkinnedModel(movedModel, modelMatrix);
		outcome.culledCount = renderer.getFrameStatistics().culledObjectCount;
		renderer.drawSkinnedModel(movedModel, Matrix4.createTranslation(-64, 0, 0));
		outcome.returnedCount = renderer.getFrameStatistics().drawnObjectCount;
		renderer.endFrame();

		// 12. 인스턴스 여럿으로는 그리지 못한다. (알리고 건너뛴다) 뼈대를 주지 않은 드로어블은 묶지 않고 하나씩 그린다.
		const originalConsoleError = console.error;
		let reportCount = 0;
		console.error = () => {
			reportCount += 1;
		};
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		renderer.drawMeshInstanced(model.getDrawableMesh(0), [{ modelMatrix }, { modelMatrix }]);
		renderer.drawMeshInstanced(model.getDrawableMesh(0), [{ modelMatrix }, { modelMatrix }]);
		const instancedDrawCount = renderer.getFrameStatistics().drawCallCount;
		renderer.endFrame();
		console.error = originalConsoleError;
		const plainQueue = new DrawQueue3D();
		for (let index = 0; index < 3; ++index) {
			plainQueue.addMesh(model.getDrawableMesh(0), Matrix4.createTranslation(index, 0, 0), { material: litMaterial });
		}
		bindTarget();
		plainQueue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		outcome.instancing = { reportCount, instancedDrawCount, plainDrawCount: renderer.getFrameStatistics().drawCallCount };

		// 13. 자세가 다른 모형 여럿. (줄은 재질 차례로 그려 드로어블이 섞인다, 뼈 행렬은 모형마다 자세가 바뀐 프레임에 한 번만 올린다)
		const { JointBlockBufferPool } = await import("/src/graphics3d/jointblock.js");
		const crowdList = [{ model, bakedMeshList: gammaStage.bakedMeshList, x: -1.25 }, { model: turnedModel, bakedMeshList: turnedMeshList, x: 1.5 }];
		const drawCrowd = (isSkinned) => {
			const queue = new DrawQueue3D();
			for (const entry of crowdList) {
				const matrix = Matrix4.createTranslation(entry.x, 0, -1);
				if (isSkinned) {
					queue.addSkinnedModel(entry.model, matrix);
					continue;
				}
				entry.model.getDrawableList().forEach((drawable, drawableIndex) => queue.addMesh(entry.bakedMeshList[drawableIndex], matrix, { material: drawable.material }));
			}
			queue.drawShadows(renderer, shadowMap);
			bindTarget();
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			return readTarget();
		};
		renderer.setShadow(shadowMap, 1);
		const originalBufferSubData = gl.bufferSubData;
		let jointUploadCount = 0;
		gl.bufferSubData = function (target, offset, source, ...rest) {
			jointUploadCount += crowdList.some((entry) => entry.model.getSkinList()[0].jointMatrixArray.length === source.length && gl.getParameter(gl.UNIFORM_BUFFER_BINDING) !== null) ? 1 : 0;
			return originalBufferSubData.call(this, target, offset, source, ...rest);
		};
		applyPose(model, TURNED_POSE);
		drawCrowd(true);
		applyPose(model, SHIFTED_POSE);
		jointUploadCount = 0;
		const crowdPixels = drawCrowd(true);
		const changedUploadCount = jointUploadCount;
		drawCrowd(true);
		const sameUploadCount = jointUploadCount - changedUploadCount;
		delete gl.bufferSubData;
		saveImage("모형 여럿", crowdPixels);
		const crowdBakedPixels = drawCrowd(false);
		renderer.setShadow(null);
		// 모음의 자리: 배열마다 하나, 열여섯 프레임을 넘게 쉰 자리는 새 배열이 이어 쓴다.
		const pool = new JointBlockBufferPool(gl);
		const jointArrayList = [1, 2, 3, 4].map((value) => new Float32Array(32).fill(value));
		const readPoolBuffer = (index, frameNumber) => {
			pool.upload(jointArrayList[index], frameNumber);
			const values = new Float32Array(32);
			gl.getBufferSubData(gl.UNIFORM_BUFFER, 0, values);
			return { buffer: gl.getParameter(gl.UNIFORM_BUFFER_BINDING), isFilled: values.every((value) => value === index + 1) };
		};
		const poolList = [readPoolBuffer(0, 1), readPoolBuffer(1, 1), readPoolBuffer(0, 17), readPoolBuffer(2, 17), readPoolBuffer(3, 18), readPoolBuffer(1, 18)];
		pool.destroy();
		outcome.crowd = {
			differentCount: countDifferent(crowdPixels, crowdBakedPixels, 1),
			drawnCount: countDifferent(crowdPixels, emptyPixels, 2),
			changedUploadCount,
			sameUploadCount,
			isPoolFilled: poolList.every((entry) => entry.isFilled),
			poolSlots: poolList.map((entry) => poolList.findIndex((other) => other.buffer === entry.buffer)),
			isPoolDestroyed: poolList.every((entry) => !gl.isBuffer(entry.buffer)),
		};

		// 14. 옛 렌더러의 화면은 그대로. (공통 길로 그린 뒤에도 같은 모형을 바이트까지 같게 그린다)
		const viewProjectionMatrix = projectionMatrix.clone();
		viewProjectionMatrix.multiply(viewMatrix);
		const drawOld = (drawnModel) => {
			bindTarget();
			gl.enable(gl.DEPTH_TEST);
			gl.disable(gl.CULL_FACE);
			skinnedRenderer.setSunDirection(0.5, 1, 0.625);
			skinnedRenderer.draw(drawnModel, viewProjectionMatrix.getElements(), modelMatrix.getElements(), ...eye);
			return readTarget();
		};
		const freshModel = await SkinnedModel.loadFromBytes(gl, await (await fetch("/tests/graphics3d/testdata/skinnedqueue.glb")).arrayBuffer(), skinnedRenderer);
		applyPose(freshModel, SHIFTED_POSE);
		const oldPixels = drawOld(freshModel);
		outcome.old = { isSame: countDifferent(oldPixels, drawOld(model), 0) === 0, drawnCount: countDifferent(oldPixels, emptyPixels, 2) };

		// 15. 지우기. (모형이 지은 버퍼와 버텍스 어레이가 남지 않는다)
		const vertexArray = freshModel.getDrawableMesh(0).bodyVertexArray;
		const constantBuffer = freshModel.getDrawableMesh(0).instanceBuffer;
		const isAlive = gl.isVertexArray(vertexArray) && gl.isBuffer(constantBuffer);
		freshModel.destroy();
		outcome.isDestroyed = isAlive && !gl.isVertexArray(vertexArray) && !gl.isBuffer(constantBuffer) && freshModel.getBoundingSphere() !== null;
		outcome.glError = gl.getError();
		return outcome;
	}, isSaving);
}
finally {
	await browser.close();
	server.close();
}

if (isSaving) {
	const savePath = path.join(fs.realpathSync(process.env.TMPDIR ?? "/tmp"), "skinnedmodelqueue");
	fs.mkdirSync(savePath, { recursive: true });
	for (const [name, dataUrl] of Object.entries(result.images)) {
		fs.writeFileSync(path.join(savePath, name.replace(/[^0-9A-Za-z가-힣]+/g, "_") + ".png"), Buffer.from(dataUrl.split(",")[1], "base64"));
	}
	console.log("화면을 " + savePath + " 에 씀");
}
for (const entry of result.caseList) {
	console.log(`${entry.name}: 차이 ${entry.difference}, 1 넘게 다른 화소 ${entry.differentCount}, 갈래를 끈 화면과 다른 화소 ${entry.effectCount}`);
}
delete result.images;
console.log(JSON.stringify(Object.assign({}, result, { caseList: undefined })));
for (const entry of result.caseList) {
	// 부드러운 그림자는 깊이 판의 끝 자리가 갈려 가장자리 화소 몇이 다르다. (GPU 의 스키닝 행렬 곱과 CPU 에서 구운 자리의 반올림)
	check(entry.difference <= 1 || (["돌린 자세", "해 그림자 PCSS"].includes(entry.name) && entry.differentCount <= 200), `${entry.name}: 구운 모형과 같은 화면 (차이 ${entry.difference}, 화소 ${entry.differentCount})`);
	check(entry.effectCount >= 100, `${entry.name}: 갈래가 걸림 (다른 화소 ${entry.effectCount})`);
}
check(result.isNameSame, "번호와 이름으로 준 드로어블의 꼴이 같은 화면");
check(result.isMergeSame, "드로어블마다의 꼴은 준 칸만 덮고 뒤 것이 이김");
check(result.cutoutShadowCount > 50, "알파 문턱의 구멍이 그림자에도: " + result.cutoutShadowCount);
check(result.probe.isModelCenter && result.probe.movedCount > 1000, "프로브는 모형 전체의 가운데에서 고름: " + JSON.stringify(result.probe));
console.log(`기능끼리 같이: 끈 화면과 다른 화소 ${result.combined.effectList.map((entry) => entry.join(" ")).join(", ")}, 거울에 비친 화소 (디졸브 0, 0.5, 1) ${result.combined.mirroredList.join("/")}, 모두 녹은 화면과 모형 없는 화면의 다른 화소 ${result.combined.goneCount}`);
for (const [name, count] of result.combined.effectList) {
	check(count > 50, `기능끼리 같이: ${name} 이 걸림 (${count})`);
}
check(result.combined.mirroredList[0] > 1000 && result.combined.mirroredList[1] > 100 && result.combined.mirroredList[1] < result.combined.mirroredList[0] && result.combined.mirroredList[2] === 0, "스킨 모형이 거울 바닥에 비치고 녹은 만큼 줄어듦: " + result.combined.mirroredList);
check(result.combined.goneCount === 0, "모두 녹으면 몸, 비친 모습, 선의 판, 그림자가 남지 않음: " + result.combined.goneCount);
check(result.optionMorphCount === 0, "꼴의 모프 가중치는 읽지 않고 모형의 것으로 그림: " + result.optionMorphCount);
check(result.chunkCount > 1000, "재질 셰이더 조각: " + result.chunkCount);
check(result.lineSplitCount > 20, "드로어블마다 준 선 번호: " + result.lineSplitCount);
check(result.relative.difference === 0 && result.relative.farDifference === 0 && result.relative.drawnCount > 10000, "카메라 상대: " + JSON.stringify(result.relative));
for (const entry of result.colorSpaceList) {
	check(entry.color.every((value) => Math.abs(value - 188) <= 1), `${entry.name} 색 공간의 sRGB 188: ${entry.color}`);
}
check(result.direct.difference === 0 && result.direct.drawnObjectCount === 5 && result.direct.drawCallCount === 5, "바로 그리기: " + JSON.stringify(result.direct));
checkEqual(result.direct.shadowDrawCount, 2, "그림자 패스의 드로어블 수");
check(result.culledCount === 4 && result.returnedCount === 4, `지금 자세로 거르기: ${result.culledCount}, ${result.returnedCount}`);
check(result.instancing.reportCount === 1 && result.instancing.instancedDrawCount === 0 && result.instancing.plainDrawCount === 3, "인스턴스 그리기: " + JSON.stringify(result.instancing));
check(result.crowd.differentCount === 0 && result.crowd.drawnCount > 10000 && result.crowd.changedUploadCount === 1 && result.crowd.sameUploadCount === 0, "자세가 다른 모형 여럿과 뼈 행렬 올리기: " + JSON.stringify(result.crowd));
check(result.crowd.isPoolFilled && result.crowd.poolSlots.join() === "0,1,0,3,1,5" && result.crowd.isPoolDestroyed, "뼈 행렬 버퍼 모음의 자리: " + JSON.stringify(result.crowd));
check(result.old.isSame && result.old.drawnCount > 5000, "옛 렌더러의 화면: " + JSON.stringify(result.old));
check(result.isDestroyed, "모형을 지우면 GL 객체도 지움");
checkEqual(result.glError, 0, "GL 오류");
checkEqual(consoleErrorList.length, 0, "콘솔 오류 " + consoleErrorList.join(" / "));
finish("skinnedmodelqueuechrome");

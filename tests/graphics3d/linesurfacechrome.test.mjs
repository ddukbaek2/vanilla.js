//==============================================================================
// 선의 판의 양면과 알파 문턱의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/linesurfacechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 2 x 2 판을 128 x 128 화면에 그린다. (직교, 월드 1 이 32 화소, 판은 64 x 64 화소)
// - 몸이 덮은 화소와 선의 판(번호가 있는 화소)이 같다. (면 버리기 셋과 앞뒤, 뒤집힌 행렬, 알파 문턱의 텍스처, UV 옮김, 상자 투영, 불투명도, 오파시티 맵, 인스턴스 틴트 알파, 인스턴스 버퍼, 모프, 디졸브)
// - 뒷면의 노멀은 보이는 쪽이다. (선의 판에 적힌 팔면체 값)
// - 그리기 줄의 자동 인스턴싱은 면 버리기, 문턱, 텍스처가 다른 것을 묶지 않고, 같으면 묶는다.
// - 화면 공간 바깥선, 모서리 어둠, 깊이 림, 화면 공간 반사: 양면 재질의 뒷면을 보는 화면이 앞면만 있는 판의 화면과, 반을 뚫은 판의 화면이 반쪽 판의 화면과 같다. (채널 차이 1 까지)
// - 미리 짓기 뒤에는 첫 프레임에 linkProgram 이 0 번이다.
// - 스킨 모형의 뼈 행렬은 그림자, 선의 판, 몸을 합쳐 자세가 바뀐 프레임에 모형마다 한 번만 올린다.
// - GL 오류가 없다. 끝에 찍는 줄은 러스트 판 tests/linesurface.rs 와 같은 값이다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>linesurface</title><body></body>");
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

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 와 찍을 값을 돌려준다)
//==============================================================================
async function runPageTest() {
	const { ToonRenderer, ToonDissolveMode, DrawQueue3D, ScreenOutline, PostProcessStack, RenderTarget, MeshBuilder, LitMaterial, UnlitMaterial, CullMode, ShadowMap, SkinnedModel, SkinnedModelRenderer, createBoxGeometry, Matrix4, Vector3 } = await import("/import.js");
	const SIZE = 128;
	const resultList = [];
	const lineList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const createContext = () => {
		const canvas = document.createElement("canvas");
		canvas.width = SIZE;
		canvas.height = SIZE;
		return canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
	};
	const identity = Matrix4.createIdentity();
	// 판 모형. (left ~ 1 의 판, isBack 이면 -z 를 보는 판, 자리와 UV 는 같다)
	const createPlate = (renderer, left, isBack, isMorphed = false) => {
		const normalZ = isBack ? -1 : 1;
		const uvLeft = (left + 1) / 2;
		const builder = new MeshBuilder();
		builder.addTriangles(new Float32Array([left, -1, 0, 1, -1, 0, 1, 1, 0, left, 1, 0]), new Float32Array([0, 0, normalZ, 0, 0, normalZ, 0, 0, normalZ, 0, 0, normalZ]), isBack ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3], identity, [1, 1, 1], 0, false, null, null, [uvLeft, 0, 1, 0, 1, 1, uvLeft, 1]);
		if (isMorphed) {
			builder.addMorphTargets(0, [{ name: "lift", positionDeltas: new Float32Array([0, 0.25, 0, 0, 0.25, 0, 0, 0.25, 0, 0, 0.25, 0]), normalDeltas: null }], identity);
		}
		return renderer.createMesh(builder.readArrays());
	};
	// 알파가 왼쪽 반 0, 오른쪽 반 1 인 텍스처와, 왼쪽 반의 반만 0 인 텍스처.
	const createAlphaTexture = (renderer, alphaList) => {
		return renderer.createTexture({ width: 4, height: 1, data: new Uint8Array(alphaList.flatMap((alpha) => [255, 255, 255, alpha])) }, { isMipmapped: false, isRepeated: true, isFiltered: false, isColorData: true });
	};
	const gl = createContext();
	const renderer = new ToonRenderer(gl);
	renderer.setAsyncProgramBuild(false);
	const frontMesh = createPlate(renderer, -1, false);
	const backMesh = createPlate(renderer, -1, true);
	const halfMesh = createPlate(renderer, 0, false);
	const morphMesh = createPlate(renderer, -1, false, true);
	const cutTexture = createAlphaTexture(renderer, [0, 0, 255, 255]);
	const quarterTexture = createAlphaTexture(renderer, [0, 255, 255, 255]);
	const outline = new ScreenOutline(gl);
	outline.setWidth(0);
	outline.setCrease(60, 0, 0);
	const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	const projectionMatrix = Matrix4.createOrthographic(-2, 2, -2, 2, 0.1, 20);
	const readPixels = () => {
		const pixels = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const clearCanvas = () => {
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, SIZE, SIZE);
		gl.clearColor(0, 0, 0, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
	};
	// 선의 판의 화소. (RGBA, 번호는 b 와 a 의 아래 6 비트)
	const plateFramebuffer = gl.createFramebuffer();
	const readPlate = (screenOutline) => {
		gl.bindFramebuffer(gl.FRAMEBUFFER, plateFramebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, screenOutline.getLineTarget().lineTexture, 0);
		const pixels = readPixels();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		return pixels;
	};
	const readLineId = (pixels, index) => pixels[index * 4 + 2] + (pixels[index * 4 + 3] & 63) * 256;
	// 몸이 덮은 화소와 선의 판이 덮은 화소. (다른 화소 수까지)
	const compareMasks = (bodyPixels, platePixels) => {
		const result = { body: 0, plate: 0, different: 0 };
		for (let index = 0; index < SIZE * SIZE; ++index) {
			const isBody = bodyPixels[index * 4] + bodyPixels[index * 4 + 1] + bodyPixels[index * 4 + 2] > 0;
			const isPlate = readLineId(platePixels, index) > 0;
			result.body += isBody ? 1 : 0;
			result.plate += isPlate ? 1 : 0;
			result.different += isBody !== isPlate ? 1 : 0;
		}
		return result;
	};
	const createLit = (options, setUp = null) => {
		const material = new LitMaterial(options);
		if (setUp !== null) {
			setUp(material);
		}
		return material;
	};
	const cutout = (material) => material.setAlphaCutoff(0.5);

	// 1. 몸과 선의 판이 덮은 화소가 같은지. (바로 그리기, 갈래마다 하나씩)
	const mirrorMatrix = Matrix4.createScale(-1, 1, 1);
	const opacityDescription = LitMaterial.createDefaultDescription();
	const opacityCanvas = document.createElement("canvas");
	opacityCanvas.width = 64;
	opacityCanvas.height = 4;
	const opacityContext = opacityCanvas.getContext("2d");
	opacityContext.fillStyle = "#000000";
	opacityContext.fillRect(0, 0, 64, 4);
	opacityContext.fillStyle = "#ffffff";
	opacityContext.fillRect(32, 0, 32, 4);
	opacityDescription.opacityImage = { source: opacityCanvas, flipY: false };
	const opacityMaterial = await LitMaterial.createFromDescription(gl, null, opacityDescription);
	const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }]);
	const instanceMatrixList = [Matrix4.createTranslation(-1, 0, 0), Matrix4.createTranslation(1, 0, 0)];
	const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, new Float32Array(instanceMatrixList.flatMap((matrix, index) => [...matrix.getElements(), 1, 1, 1, index === 0 ? 0.3 : 1])));
	const instanceList = instanceMatrixList.map((matrix, index) => ({ modelMatrix: matrix, tintColor: [1, 1, 1, index === 0 ? 0.3 : 1] }));
	const caseList = [
		["Lit back 앞면", frontMesh, { material: createLit({}) }, 4096],
		["Lit back 뒷면", backMesh, { material: createLit({}) }, 0],
		["Lit off 앞면", frontMesh, { material: createLit({ cullMode: CullMode.off }) }, 4096],
		["Lit off 뒷면", backMesh, { material: createLit({ cullMode: CullMode.off }) }, 4096],
		["Lit front 앞면", frontMesh, { material: createLit({ cullMode: CullMode.front }) }, 0],
		["Lit front 뒷면", backMesh, { material: createLit({ cullMode: CullMode.front }) }, 4096],
		["Unlit off 뒷면", backMesh, { material: new UnlitMaterial({ cullMode: CullMode.off }) }, 4096],
		["툰 뒷면", backMesh, {}, 0],
		["Lit off 뒷면 거울", backMesh, { material: createLit({ cullMode: CullMode.off }) }, 4096, mirrorMatrix],
		["Lit back 앞면 거울", frontMesh, { material: createLit({}) }, 4096, mirrorMatrix],
		["툰 문턱", frontMesh, { alphaCutoff: 0.5, baseColorTexture: cutTexture }, 2048],
		["툰 문턱 UV 옮김", frontMesh, { alphaCutoff: 0.5, baseColorTexture: cutTexture, uvTransform: [0.25, 0, 2, 1] }, 2048],
		["툰 문턱 상자 투영", frontMesh, { alphaCutoff: 0.5, baseColorTexture: quarterTexture, boxProjectionScale: 0.5 }, 3072],
		["툰 문턱 거울", frontMesh, { alphaCutoff: 0.5, baseColorTexture: quarterTexture }, 3072, mirrorMatrix],
		["툰 문턱 디졸브", frontMesh, { alphaCutoff: 0.5, baseColorTexture: cutTexture, dissolveMode: ToonDissolveMode.uv, dissolveAmount: 0.25 }, 1536],
		["툰 문턱 모프", morphMesh, { alphaCutoff: 0.5, baseColorTexture: cutTexture, morphWeights: [1] }, 2048],
		["Lit 문턱", frontMesh, { material: createLit({ baseColorTexture: cutTexture }, cutout) }, 2048],
		["Lit 꼴의 문턱", frontMesh, { material: createLit({ baseColorTexture: cutTexture }), alphaCutoff: 0.25 }, 2048],
		["Lit 문턱과 불투명도 0.75", frontMesh, { material: createLit({ baseColorTexture: cutTexture, opacity: 0.75 }, cutout) }, 2048],
		["Lit 문턱과 불투명도 0.25", frontMesh, { material: createLit({ baseColorTexture: cutTexture, opacity: 0.25 }, cutout) }, 0],
		["Lit 문턱 off 뒷면", backMesh, { material: createLit({ baseColorTexture: cutTexture, cullMode: CullMode.off }, cutout) }, 2048],
		["Lit 오파시티 맵", frontMesh, { material: opacityMaterial }, 2048],
		["Unlit 문턱", frontMesh, { material: new UnlitMaterial({ baseColorTexture: quarterTexture }), alphaCutoff: 0.5 }, 3072],
		["툰 인스턴스 틴트 알파", frontMesh, { alphaCutoff: 0.5 }, 4096, null, "instances"],
		["Lit 인스턴스 틴트 알파", frontMesh, { material: createLit({}, cutout) }, 4096, null, "instances"],
		["툰 인스턴스 버퍼", frontMesh, { alphaCutoff: 0.5 }, 4096, null, "buffer"],
	];
	for (const [name, mesh, options, expectedCount, matrix = null, instanceKind = "none"] of caseList) {
		const drawOptions = Object.assign({ hasOutline: false }, options);
		const modelMatrix = matrix !== null ? matrix : identity;
		clearCanvas();
		if (outline.beginLineIds(viewMatrix, projectionMatrix)) {
			if (instanceKind === "instances") {
				outline.drawMeshInstanced(mesh, instanceList, 300, drawOptions);
			}
			else if (instanceKind === "buffer") {
				outline.drawMeshInstanceBuffer(mesh, instanceBuffer, 2, 300, drawOptions);
			}
			else {
				outline.drawMesh(mesh, modelMatrix, 300, drawOptions);
			}
			outline.endLineIds();
		}
		const platePixels = readPlate(outline);
		clearCanvas();
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		if (instanceKind === "instances") {
			renderer.drawMeshInstanced(mesh, instanceList, drawOptions);
		}
		else if (instanceKind === "buffer") {
			renderer.drawMeshInstanceBuffer(mesh, instanceBuffer, 2, drawOptions);
		}
		else {
			renderer.drawMesh(mesh, modelMatrix, drawOptions);
		}
		renderer.endFrame();
		const masks = compareMasks(readPixels(), platePixels);
		// 덮인 화소의 노멀이 모두 보이는 쪽(+z)인지. (팔면체 접기의 rg 가 0.5, 1)
		let awayCount = 0;
		for (let index = 0; index < SIZE * SIZE; ++index) {
			awayCount += readLineId(platePixels, index) > 0 && !(Math.abs(platePixels[index * 4] - 128) <= 1 && platePixels[index * 4 + 1] === 255) ? 1 : 0;
		}
		lineList.push(`${name}: 몸 ${masks.body}, 선의 판 ${masks.plate}, 다른 화소 ${masks.different}`);
		check(masks.body === expectedCount && masks.different === 0, `${name}: 몸과 선의 판이 덮은 화소 (${JSON.stringify(masks)}, 바란 것 ${expectedCount})`);
		check(awayCount === 0, `${name}: 노멀이 보이는 쪽 (아닌 화소 ${awayCount})`);
	}

	// 2. 그리기 줄의 묶기. (1/4 크기 판 열여섯, 면 버리기와 문턱과 텍스처가 섞여 있다)
	{
		const sharedCut = createLit({ baseColorTexture: cutTexture }, cutout);
		const kindList = [
			[frontMesh, { alphaCutoff: 0.5, baseColorTexture: cutTexture }],
			[frontMesh, { alphaCutoff: 0.5, baseColorTexture: quarterTexture }],
			[frontMesh, { material: sharedCut }],
			[frontMesh, { material: createLit({}) }],
			[backMesh, { material: createLit({ cullMode: CullMode.off }) }],
			[backMesh, { material: createLit({ cullMode: CullMode.back }) }],
			[backMesh, { material: createLit({ cullMode: CullMode.front }) }],
			[frontMesh, {}],
		];
		const queue = new DrawQueue3D();
		for (let index = 0; index < 32; ++index) {
			const [mesh, options] = kindList[index % kindList.length];
			const matrix = Matrix4.createTranslation((index % 8) * 0.5 - 1.75, Math.floor(index / 8) * 0.5 - 0.75, 0);
			matrix.multiply(Matrix4.createScale(0.1875, 0.1875, 1));
			queue.addMesh(mesh, matrix, Object.assign({ hasOutline: false, castsShadow: false }, options));
		}
		queue.setScreenOutline(outline);
		let lineDrawCount = 0;
		const drawElementsInstanced = gl.drawElementsInstanced.bind(gl);
		const drawElements = gl.drawElements.bind(gl);
		const countLineDraw = () => {
			lineDrawCount += gl.getParameter(gl.FRAMEBUFFER_BINDING) !== null ? 1 : 0;
		};
		gl.drawElementsInstanced = (...argumentList) => {
			countLineDraw();
			drawElementsInstanced(...argumentList);
		};
		gl.drawElements = (...argumentList) => {
			countLineDraw();
			drawElements(...argumentList);
		};
		clearCanvas();
		queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		delete gl.drawElementsInstanced;
		delete gl.drawElements;
		const bodyPixels = readPixels();
		const masks = compareMasks(bodyPixels, readPlate(outline));
		lineList.push(`그리기 줄의 묶기: 몸 ${masks.body}, 선의 판 ${masks.plate}, 다른 화소 ${masks.different}, 선의 판 그리기 ${lineDrawCount}`);
		check(masks.body > 0 && masks.different === 0, `그리기 줄의 묶기: 몸과 선의 판이 덮은 화소 (${JSON.stringify(masks)})`);
		check(lineDrawCount === 7, `그리기 줄의 묶기: 앞면만 그리고 문턱이 없는 두 꼴은 한 묶음, 나머지 여섯은 하나씩 (${lineDrawCount})`);
	}

	// 3. 선의 판을 읽는 효과 넷. (양면 재질의 뒷면은 앞면만 있는 판과, 뚫은 판은 반쪽 판과 같은 화면)
	{
		const output = new RenderTarget(gl, SIZE, SIZE, false);
		const boxBuilder = new MeshBuilder();
		boxBuilder.addPart(createBoxGeometry(1, 1, 1), identity, "#ffffff", { hasOutline: false });
		const boxMesh = renderer.createMesh(boxBuilder.readArrays());
		const readPlacement = (x, y, z, scaleX, scaleY, scaleZ) => {
			const matrix = Matrix4.createTranslation(x, y, z);
			matrix.multiply(Matrix4.createScale(scaleX, scaleY, scaleZ));
			return matrix;
		};
		const floorMaterial = new UnlitMaterial({ baseColorFactor: [0.05, 0.05, 0.4] });
		const wallMaterial = createLit({ baseColorFactor: [0.5, 0.5, 0.5] });
		const plateMatrix = readPlacement(0, 0.75, 0, 0.75, 0.75, 1);
		const perspectiveView = Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0));
		const perspectiveProjection = Matrix4.createPerspective(2 * Math.atan(0.5), 1, 0.1, 100);
		const postProcess = new PostProcessStack(gl, SIZE, SIZE, { depthBits: 24, useFloatColor: false });
		postProcess.setBloom(false, 0, 1, 2);
		const effectOutline = new ScreenOutline(gl);
		effectOutline.setColor([0, 1, 0, 1]);
		// { 이름, 켜기, 바깥선을 긋는지 } (화면 공간 반사는 뒤의 벽을 빼고 본다, 벽이 있으면 판이 선의 판에 없어도 벽에 닿은 광선이 같은 자리의 판 색을 읽는다)
		const effectList = [
			["바깥선", () => {}, true],
			["모서리 어둠", () => postProcess.setAmbientOcclusion(true, 1, 0.5, 1), false],
			["깊이 림", () => postProcess.setDepthRim({ isEnabled: true, width: 3, threshold: 0.1, color: [1, 0, 0], strength: 1 }), false],
			["화면 공간 반사", () => postProcess.setScreenReflection({ isEnabled: true, resolutionScale: 1, maximumSteps: 64 }), false],
		];
		const drawFrame = (mesh, options, isOutlined, hasWall) => {
			output.bind();
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT);
			renderer.setHdrOutput(postProcess.getUseFloatColor());
			const queue = new DrawQueue3D();
			queue.setPostProcess(postProcess);
			queue.setScreenOutline(isOutlined ? effectOutline : null);
			queue.addMesh(boxMesh, readPlacement(0, -0.5, 0, 40, 1, 40), { material: floorMaterial, screenReflection: 1, hasScreenOutline: false, hasCreaseLine: false, lineId: 1 });
			if (hasWall) {
				queue.addMesh(boxMesh, readPlacement(0, 5, -1.25, 40, 10, 1), { material: wallMaterial, hasScreenOutline: false, hasCreaseLine: false, lineId: 2 });
			}
			if (mesh !== null) {
				queue.addMesh(mesh, plateMatrix, Object.assign({ hasOutline: false, lineId: 3 }, options));
			}
			postProcess.begin([0, 0, 0]);
			queue.drawWithMatrices(renderer, perspectiveView, perspectiveProjection);
			postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
			output.bind();
			return readPixels();
		};
		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				count += [0, 1, 2].some((channel) => Math.abs(first[index + channel] - second[index + channel]) > 1) ? 1 : 0;
			}
			return count;
		};
		const pairList = [
			["Lit 양면", backMesh, { material: createLit({ baseColorFactor: [0.8, 0.4, 0.1], cullMode: CullMode.off }) }, frontMesh, { material: createLit({ baseColorFactor: [0.8, 0.4, 0.1] }) }],
			["Unlit 양면", backMesh, { material: new UnlitMaterial({ baseColorFactor: [0.8, 0.4, 0.1], cullMode: CullMode.off }) }, frontMesh, { material: new UnlitMaterial({ baseColorFactor: [0.8, 0.4, 0.1] }) }],
			["툰 문턱", frontMesh, { alphaCutoff: 0.5, baseColorTexture: cutTexture }, halfMesh, { baseColorTexture: cutTexture }],
			["Lit 문턱", frontMesh, { material: createLit({ baseColorFactor: [0.8, 0.4, 0.1], baseColorTexture: cutTexture }, cutout) }, halfMesh, { material: createLit({ baseColorFactor: [0.8, 0.4, 0.1] }) }],
			["Unlit 문턱", frontMesh, { material: new UnlitMaterial({ baseColorFactor: [0.8, 0.4, 0.1], baseColorTexture: cutTexture }), alphaCutoff: 0.5 }, halfMesh, { material: new UnlitMaterial({ baseColorFactor: [0.8, 0.4, 0.1] }) }],
		];
		for (const [effectName, setUp, isOutlined] of effectList) {
			postProcess.setAmbientOcclusion(false);
			postProcess.setDepthRim(null);
			postProcess.setScreenReflection(null);
			const hasWall = effectName !== "화면 공간 반사";
			const offPixelsList = pairList.map(([, mesh, options]) => drawFrame(mesh, options, false, hasWall));
			setUp();
			const emptyPixels = drawFrame(null, {}, isOutlined, hasWall);
			for (let index = 0; index < pairList.length; ++index) {
				const [name, mesh, options, referenceMesh, referenceOptions] = pairList[index];
				const pixels = drawFrame(mesh, options, isOutlined, hasWall);
				const difference = countDifferent(pixels, drawFrame(referenceMesh, referenceOptions, isOutlined, hasWall));
				const effectCount = countDifferent(pixels, offPixelsList[index]);
				const bodyCount = countDifferent(pixels, emptyPixels);
				lineList.push(`${effectName}, ${name}: 견줄 화면과 다른 화소 ${difference}, 효과가 바꾼 화소 ${effectCount}`);
				check(difference === 0, `${effectName}, ${name}: 견줄 화면과 같음 (다른 화소 ${difference})`);
				check(effectCount > 50 && bodyCount > 500, `${effectName}, ${name}: 효과가 걸림 (${effectCount}, ${bodyCount})`);
			}
		}
		postProcess.destroy();
	}

	// 4. 미리 짓기. (새 컨텍스트에서 양면과 문턱을 쓰는 줄을 미리 지으면 첫 프레임에 프로그램을 짓지 않는다)
	{
		const prewarmContext = createContext();
		const prewarmRenderer = new ToonRenderer(prewarmContext);
		const prewarmOutline = new ScreenOutline(prewarmContext);
		const prewarmTexture = createAlphaTexture(prewarmRenderer, [0, 0, 255, 255]);
		const prewarmBackMesh = createPlate(prewarmRenderer, -1, true);
		const prewarmMorphMesh = createPlate(prewarmRenderer, -1, false, true);
		const queue = new DrawQueue3D();
		queue.setScreenOutline(prewarmOutline);
		queue.addMesh(prewarmBackMesh, identity, { material: createLit({ cullMode: CullMode.off }) });
		queue.addMesh(prewarmBackMesh, identity, { material: createLit({ baseColorTexture: prewarmTexture, cullMode: CullMode.off }, cutout) });
		queue.addMesh(prewarmMorphMesh, identity, { alphaCutoff: 0.5, baseColorTexture: prewarmTexture, morphWeights: [1], hasOutline: false });
		await prewarmRenderer.prewarmDrawQueue(queue).wait();
		let linkCount = 0;
		const linkProgram = prewarmContext.linkProgram.bind(prewarmContext);
		prewarmContext.linkProgram = (program) => {
			linkCount += 1;
			linkProgram(program);
		};
		queue.drawWithMatrices(prewarmRenderer, viewMatrix, projectionMatrix);
		lineList.push(`미리 짓기 뒤 첫 프레임의 linkProgram ${linkCount}`);
		check(linkCount === 0, `미리 짓기 뒤 첫 프레임에 짓지 않음 (${linkCount})`);
		check(prewarmContext.getError() === 0, "미리 짓기 컨텍스트의 GL 오류 없음");
	}

	// 5. 뼈 행렬 올리기. (스킨 모형 셋을 그림자, 선의 판, 몸에 그리고 올린 수를 센다)
	{
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const sourceModel = await SkinnedModel.loadFromUrl(gl, "/tests/graphics3d/testdata/skinnedqueue.glb", skinnedRenderer);
		const modelList = [sourceModel, sourceModel.createInstance(), sourceModel.createInstance()];
		const shadowMap = new ShadowMap(gl, 256);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.4, -1, -0.3), 4, 0.5, 20);
		const queue = new DrawQueue3D();
		queue.setScreenOutline(outline);
		const drawCounted = () => {
			let uploadCount = 0;
			const bufferSubData = gl.bufferSubData.bind(gl);
			gl.bufferSubData = (...argumentList) => {
				uploadCount += argumentList[0] === gl.UNIFORM_BUFFER && modelList.some((model) => model.getSkinList().some((skin) => skin.jointMatrixArray === argumentList[2])) ? 1 : 0;
				bufferSubData(...argumentList);
			};
			queue.clear();
			modelList.forEach((model, index) => queue.addSkinnedModel(model, Matrix4.createTranslation(index - 1, -0.5, 0)));
			queue.drawShadows(renderer, shadowMap);
			clearCanvas();
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			delete gl.bufferSubData;
			return uploadCount;
		};
		modelList.forEach((model, index) => {
			model.getSkinList()[0].jointMatrixArray[12] += 0.01 * (index + 1);
		});
		const firstCount = drawCounted();
		const sameCount = drawCounted();
		modelList[1].getSkinList()[0].jointMatrixArray[12] += 0.05;
		const movedCount = drawCounted();
		const skinCount = sourceModel.getSkinList().length * modelList.length;
		lineList.push(`뼈 행렬 올리기: 스킨 ${skinCount}, 처음 ${firstCount}, 같은 자세 ${sameCount}, 하나만 움직임 ${movedCount}`);
		check(firstCount === skinCount && sameCount === 0 && movedCount === 1, `뼈 행렬은 자세가 바뀐 것만 한 번 (${skinCount}, ${firstCount}, ${sameCount}, ${movedCount})`);
		queue.clear();
		// 줄 없이 이 객체만으로 그리면 제 버퍼에 올린다.
		if (outline.beginLineIds(viewMatrix, projectionMatrix)) {
			outline.drawMesh(sourceModel.getDrawableMesh(0), identity, 5, { jointMatrices: sourceModel.getSkinList()[0].jointMatrixArray });
			outline.endLineIds();
		}
	}
	const glError = gl.getError();
	check(glError === 0, `GL 오류 없음 (${glError})`);
	return { resultList: resultList, lineList: lineList };
}

const consoleErrorList = [];
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("favicon") && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + server.address().port + "/");
	const result = await page.evaluate(runPageTest);
	for (const line of result.lineList) {
		console.log(line);
	}
	for (const entry of result.resultList) {
		check(entry.isPassed, entry.message);
	}
}
finally {
	await browser.close();
	server.close();
}
check(consoleErrorList.length === 0, "콘솔 오류 없음 (" + consoleErrorList.join(" / ") + ")");
finish("linesurfacechrome");

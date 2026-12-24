//==============================================================================
// 툰 바깥선 갈래(꼭짓점 깊이 밀기, 굵기 텍스처, 색 텍스처, 바탕색 섞기)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonoutlinefeatureschrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 회색 구(#808080, 바깥선 굵기 0.08)를 화면 세 칸에 하나씩 그린다. 해는 앞에서 오고 선 색은 sRGB (0.2, 0.4, 0.6) 이다.
//   탐침은 칸마다 구 위쪽 바깥선 테의 화소다. (감마 색 공간이라 선 색과 바탕색을 sRGB 그대로 곱한다, 해 빛색은 흰색)
// - 끈 값은 화소가 그대로다: 깊이 밀기가 없는 모형의 outlineVertexDepthScale, 몫 0 의 바탕색 꼴, R 255 굵기 텍스처는 주지 않은 그리기와 같다.
// - 굵기 텍스처 R 0 은 그 칸의 선이 사라진다. (탐침이 바탕 색)
// - 색 텍스처는 선 색에 곱한다. 바탕색 섞기: multiply 는 선 색 x mix(1, 바탕, 몫), replace 는 mix(선 색, 바탕 x 배, 몫), 틴트와 바탕색 텍스처도 바탕에 곱한다. 탐침을 손셈과 견준다. (반올림 차 1 까지)
//   선형 색 공간 렌더러의 multiply 는 선형 값으로 곱하고 sRGB 로 돌린 값이다.
// - 꼭짓점 깊이 밀기: 큰 구 앞의 작은 구 껍데기만 0.5 밀면 큰 구 몸 위의 안쪽 선은 사라지고(탐침이 바깥선 없는 그리기의 몸 화소) 바탕 위의 바깥 선은 남는다.
//   MeshBuilder 의 outlineDepthOffsets 로 지은 모형과 GLB(tests/graphics3d/testdata/outlinedepthprobe.glb, 작은 구의 COLOR_0 R 1)를 outlineDepthFromVertexColor "r", outlineDepthScale 0.5 로 읽은 모형은 깊이 밀기 배열과 화소가 같다.
// - 껍데기 꼭짓점 색의 GPU 버퍼(점마다 12 바이트)는 바탕색을 섞는 바깥선을 처음 그릴 때만 올라간다. 섞지 않고 그린 동안에는 없고, 한 번 올린 뒤에는 늘지 않고, 모형을 지우면 함께 지워진다.
//   색을 올리기 전에 인스턴스 버퍼로 그린 적이 있는 모형도 같은 색으로 그리고, 색이 다른 두 부품을 한 모형으로 지은 것과 따로 지은 것의 화소가 같다(채널마다 1 까지). 점마다 색이 다른 껍데기는 줄여 들고 있던 것과 그대로 들고 있던 것의 화소가 같다.
// - GL 오류가 없다. 탐침 화소는 러스트 판 tests/toonoutlinefeatures.rs 와 같은 값이다.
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
		response.end("<!doctype html><title>toon outline features</title><body><canvas id=\"canvas\" width=\"480\" height=\"200\"></canvas><canvas id=\"linearCanvas\" width=\"480\" height=\"200\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, ToonOutlineBaseColorMode, ToonVertexColorChannel, MeshBuilder, GpuMemoryTracker, ColorSpace, readGlbArrays, createSphereGeometry, Matrix4, Vector3 } = await import("/import.js");
		const width = 480;
		const height = 200;
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 4.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.6, width / height, 0.1, 50);
		const lineColor = [0.2, 0.4, 0.6, 1];
		// 렌더러와 회색 구. (부품 색과 UV 를 껍데기 점마다 베낀다)
		const createScene = (canvasName, colorSpace) => {
			const webGL2RenderingContext = document.getElementById(canvasName).getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
			const renderer = new ToonRenderer(webGL2RenderingContext, { colorSpace: colorSpace });
			renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
			renderer.setOutlineColor(lineColor);
			const builder = new MeshBuilder();
			builder.addPart(createSphereGeometry(0.5, 32, 16), Matrix4.createIdentity(), "#808080", { outlineWidth: 0.08 });
			return { webGL2RenderingContext: webGL2RenderingContext, renderer: renderer, sphereMesh: renderer.createMesh(builder.readArrays()) };
		};
		const scene = createScene("canvas", ColorSpace.gamma);
		const linearScene = createScene("linearCanvas", ColorSpace.linear);
		const renderer = scene.renderer;
		// 텍스처 짓기. (1 x 1, 거르지 않음)
		const createTexture = (targetRenderer, texel, isColorData) => {
			return targetRenderer.createTexture({ width: 1, height: 1, data: new Uint8Array(texel) }, { isMipmapped: false, isRepeated: false, isFiltered: false, isColorData: isColorData });
		};
		const widthFullTexture = createTexture(renderer, [255, 255, 255, 255], false);
		const widthZeroTexture = createTexture(renderer, [0, 0, 0, 255], false);
		const colorTexture = createTexture(renderer, [128, 255, 64, 255], true);
		const baseTexture = createTexture(renderer, [255, 128, 0, 255], true);
		// 큰 구 앞의 작은 구. (GLB 와 같은 f32 자리, 작은 구의 껍데기만 깊이 밀기 0.5)
		const partList = [{ radius: 0.6, center: [0, 0, 0], depthOffset: 0 }, { radius: 0.25, center: [0.55, 0.05, 0.75], depthOffset: 0.5 }];
		const partColor = [0, 1, 2].map(() => Math.pow(0.5, 1 / 2.2));
		const createPairArrays = (hasDepth) => {
			const builder = new MeshBuilder();
			for (const part of partList) {
				const geometry = createSphereGeometry(part.radius, 16, 12);
				const vertexCount = geometry.positions.length / 3;
				const positions = new Float32Array(vertexCount * 3);
				for (let index = 0; index < vertexCount * 3; ++index) {
					positions[index] = geometry.positions[index] + part.center[index % 3];
				}
				const normals = Float32Array.from(geometry.normals);
				builder.addTriangles(positions, normals, geometry.indices, Matrix4.createIdentity(), partColor, 0, false, null, null);
				const depthOffsets = new Array(vertexCount).fill(part.depthOffset);
				builder.addTriangleShell(Array.from(positions), Array.from(normals), geometry.indices, Matrix4.createIdentity(), 0.06, null, null, null, { colors: partColor, depthOffsets: hasDepth ? depthOffsets : null });
			}
			return builder.readArrays();
		};
		const pairArrays = createPairArrays(true);
		const pairMesh = renderer.createMesh(pairArrays);
		const pairPlainMesh = renderer.createMesh(createPairArrays(false));
		const glbBuffer = await (await fetch("/tests/graphics3d/testdata/outlinedepthprobe.glb")).arrayBuffer();
		const glbArrays = readGlbArrays(glbBuffer, { width: 0.06, addedParts: ["big", "small"], outlineDepthFromVertexColor: ToonVertexColorChannel.r, outlineDepthScale: 0.5 }, ColorSpace.gamma);
		const glbMesh = renderer.createMesh(glbArrays);
		const readFrame = (targetScene, drawList) => {
			const context = targetScene.webGL2RenderingContext;
			context.bindFramebuffer(context.FRAMEBUFFER, null);
			context.viewport(0, 0, width, height);
			context.clearColor(0.9, 0.9, 0.9, 1);
			context.clear(context.COLOR_BUFFER_BIT | context.DEPTH_BUFFER_BIT);
			targetScene.renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			for (const draw of drawList) {
				const options = Object.assign({ rimScale: 0 }, draw.options);
				if (draw.instanceBuffer !== undefined) {
					targetScene.renderer.drawMeshInstanceBuffer(draw.mesh, draw.instanceBuffer, 1, options);
				}
				else {
					targetScene.renderer.drawMesh(draw.mesh, Matrix4.createTranslation(draw.x, 0, 0), options);
				}
			}
			targetScene.renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			context.readPixels(0, 0, width, height, context.RGBA, context.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		// 회색 구 세 칸. (칸 x -1.6, 0, 1.6)
		const readSphereFrame = (targetScene, optionsList) => {
			return readFrame(targetScene, optionsList.map((options, index) => ({ mesh: targetScene.sphereMesh, x: -1.6 + 1.6 * index, options: options })));
		};
		const readPairFrame = (mesh, options) => {
			return readFrame(scene, [{ mesh: mesh, x: 0, options: options }]);
		};
		// 다른 화소 수. (tolerance 를 주면 채널 하나라도 그보다 크게 다른 화소)
		const countDifferences = (first, second, tolerance = 0) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				if (Math.abs(first[index] - second[index]) > tolerance || Math.abs(first[index + 1] - second[index + 1]) > tolerance || Math.abs(first[index + 2] - second[index + 2]) > tolerance) {
					count++;
				}
			}
			return count;
		};
		const readPixel = (pixels, pixelX, pixelY) => {
			const index = (pixelY * width + pixelX) * 4;
			return [pixels[index], pixels[index + 1], pixels[index + 2]];
		};
		// 칸마다 구 위쪽 바깥선 테의 탐침. (구 몸 반지름 약 37 화소, 껍데기 약 43 화소)
		const probeXList = [122, 240, 358];
		const readProbes = (pixels) => {
			return probeXList.map((pixelX) => readPixel(pixels, pixelX, 140));
		};
		const frames = {};
		frames.plain = readSphereFrame(scene, [{}, {}, {}]);
		frames.off = readSphereFrame(scene, [{ outlineVertexDepthScale: 3 }, { outlineBaseColorBlend: 0, outlineBaseColorMode: ToonOutlineBaseColorMode.replace, outlineBaseColorScale: 2 }, { outlineWidthTexture: widthFullTexture }]);
		frames.width = readSphereFrame(scene, [{ outlineWidthTexture: widthZeroTexture }, { outlineColorTexture: colorTexture }, { outlineBaseColorBlend: 1, outlineColorTexture: colorTexture }]);
		frames.base = readSphereFrame(scene, [{ outlineBaseColorBlend: 1 }, { outlineBaseColorBlend: 0.5 }, { outlineBaseColorBlend: 1, outlineBaseColorMode: ToonOutlineBaseColorMode.replace, outlineBaseColorScale: 0.42 }]);
		frames.baseTint = readSphereFrame(scene, [{ outlineBaseColorBlend: 1, tintColor: [1, 0.5, 0.5, 1] }, { outlineBaseColorBlend: 1, baseColorTexture: baseTexture }, { outlineBaseColorBlend: 0.5, outlineBaseColorMode: ToonOutlineBaseColorMode.replace }]);
		frames.linearPlain = readSphereFrame(linearScene, [{}, {}, {}]);
		frames.linearBase = readSphereFrame(linearScene, [{ outlineBaseColorBlend: 1 }, {}, {}]);
		// 꼭짓점 깊이 밀기.
		frames.pairPlain = readPairFrame(pairPlainMesh, {});
		frames.pairDepthOff = readPairFrame(pairMesh, { outlineVertexDepthScale: 0 });
		frames.pairDepth = readPairFrame(pairMesh, {});
		frames.pairBody = readPairFrame(pairMesh, { hasOutline: false });
		frames.glbDepth = readPairFrame(glbMesh, {});
		// 껍데기 꼭짓점 색 올리기. (왼쪽 칸 회색 구와 오른쪽 칸 주황 구를 한 모형으로, 인스턴스 버퍼로 먼저 섞지 않고 그린 뒤 섞는다)
		const gpuMemoryTracker = GpuMemoryTracker.attach(scene.webGL2RenderingContext);
		const readBufferBytes = () => gpuMemoryTracker.readUsage().kindTable.buffer.bytes;
		const createPartArrays = (partOptionList) => {
			const builder = new MeshBuilder();
			for (const partOptions of partOptionList) {
				builder.addPart(createSphereGeometry(0.5, 32, 16), Matrix4.createTranslation(partOptions.x, 0, 0), partOptions.color, { outlineWidth: 0.08 });
			}
			return builder.readArrays();
		};
		const leftPart = { x: -1.6, color: "#808080" };
		const rightPart = { x: 1.6, color: "#ff8000" };
		const leftMesh = renderer.createMesh(createPartArrays([leftPart]));
		const rightMesh = renderer.createMesh(createPartArrays([rightPart]));
		const blendOptions = { outlineBaseColorBlend: 1 };
		const byteList = [readBufferBytes()];
		const colorArrays = createPartArrays([leftPart, rightPart]);
		const colorMesh = renderer.createMesh(colorArrays);
		const instanceBuffer = renderer.createInstanceBuffer(renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }]), new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1]));
		frames.colorPlain = readFrame(scene, [{ mesh: colorMesh, x: 0, options: {} }]);
		frames.colorPlainInstance = readFrame(scene, [{ mesh: colorMesh, x: 0, options: {}, instanceBuffer: instanceBuffer }]);
		byteList.push(readBufferBytes());
		frames.colorInstance = readFrame(scene, [{ mesh: colorMesh, x: 0, options: blendOptions, instanceBuffer: instanceBuffer }]);
		byteList.push(readBufferBytes());
		frames.color = readFrame(scene, [{ mesh: colorMesh, x: 0, options: blendOptions }]);
		byteList.push(readBufferBytes());
		renderer.deleteInstanceBuffer(instanceBuffer);
		renderer.deleteMesh(colorMesh);
		byteList.push(readBufferBytes());
		frames.colorParts = readFrame(scene, [{ mesh: leftMesh, x: 0, options: blendOptions }, { mesh: rightMesh, x: 0, options: blendOptions }]);
		// 점마다 색이 다른 껍데기. (화면 밖의 큰 단색 껍데기를 앞에 더하면 색을 줄여 들고 있는 꼴이 된다)
		const createVertexColorMesh = (hasFarPart) => {
			const builder = new MeshBuilder();
			if (hasFarPart) {
				builder.addPart(createSphereGeometry(0.5, 64, 32), Matrix4.createTranslation(0, 0, 100), "#204060", { outlineWidth: 0.08 });
			}
			const geometry = createSphereGeometry(0.5, 32, 16);
			const colors = [];
			for (let pointIndex = 0; pointIndex < geometry.positions.length; pointIndex += 3) {
				colors.push(geometry.positions[pointIndex] + 0.5, geometry.positions[pointIndex + 1] + 0.5, geometry.positions[pointIndex + 2] + 0.5);
			}
			builder.addTriangles(geometry.positions, geometry.normals, geometry.indices, Matrix4.createIdentity(), [0.5, 0.5, 0.5], 0, false, null, null);
			builder.addTriangleShell(geometry.positions, geometry.normals, geometry.indices, Matrix4.createIdentity(), 0.08, null, null, null, { colors: colors });
			return renderer.createMesh(builder.readArrays());
		};
		frames.vertexColor = readFrame(scene, [{ mesh: createVertexColorMesh(false), x: 0, options: blendOptions }]);
		frames.vertexColorPacked = readFrame(scene, [{ mesh: createVertexColorMesh(true), x: 0, options: blendOptions }]);
		const innerProbe = [264, 104];
		const outerProbe = [314, 104];
		const error = scene.webGL2RenderingContext.getError();
		const linearError = linearScene.webGL2RenderingContext.getError();
		const depthDataDifference = glbArrays.outlineDepthData.length !== pairArrays.outlineDepthData.length ? -1 : Array.from(glbArrays.outlineDepthData).filter((value, index) => value !== pairArrays.outlineDepthData[index]).length;
		return {
			error: error,
			linearError: linearError,
			off: countDifferences(frames.plain, frames.off),
			widthVisible: countDifferences(frames.plain, frames.width),
			plainProbes: readProbes(frames.plain),
			widthProbes: readProbes(frames.width),
			baseProbes: readProbes(frames.base),
			baseTintProbes: readProbes(frames.baseTint),
			linearPlainProbes: readProbes(frames.linearPlain),
			linearBaseProbes: readProbes(frames.linearBase),
			background: readPixel(frames.plain, 5, 5),
			pairOff: countDifferences(frames.pairPlain, frames.pairDepthOff),
			pairDepthVisible: countDifferences(frames.pairPlain, frames.pairDepth),
			glbDifference: countDifferences(frames.pairDepth, frames.glbDepth),
			depthDataLength: [pairArrays.outlineDepthData.length, glbArrays.outlineDepthData.length],
			depthDataDifference: depthDataDifference,
			pairPlainProbes: [readPixel(frames.pairPlain, innerProbe[0], innerProbe[1]), readPixel(frames.pairPlain, outerProbe[0], outerProbe[1])],
			pairDepthProbes: [readPixel(frames.pairDepth, innerProbe[0], innerProbe[1]), readPixel(frames.pairDepth, outerProbe[0], outerProbe[1])],
			pairBodyProbe: readPixel(frames.pairBody, innerProbe[0], innerProbe[1]),
			colorByteList: byteList.map((bytes) => bytes - byteList[0]),
			colorVertexCount: colorArrays.outlineVertexData.length / 3,
			colorProbes: readProbes(frames.color),
			colorDifferences: [countDifferences(frames.colorPlain, frames.colorPlainInstance), countDifferences(frames.color, frames.colorInstance), countDifferences(frames.color, frames.colorParts, 1), countDifferences(frames.vertexColor, frames.vertexColorPacked)],
			vertexColorProbe: readPixel(frames.vertexColor, probeXList[1], 140),
		};
	});
}
finally {
	await browser.close();
	server.close();
}
console.log(JSON.stringify(result));

// 손셈. (감마 색 공간은 sRGB 그대로 곱하고 255 를 곱해 반올림)
const toByte = (value) => Math.round(Math.max(0, Math.min(1, value)) * 255);
const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));
const toSrgb = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055);
const lineColor = [0.2, 0.4, 0.6];
const gray = 128 / 255;
const mix = (first, second, amount) => first + (second - first) * amount;
const checkPixel = (actual, expected, message) => {
	const isClose = actual.every((value, index) => Math.abs(value - expected[index]) <= 1);
	check(isClose, message + " (" + actual.join(", ") + " 기대 " + expected.join(", ") + ")");
};
const lineBytes = lineColor.map(toByte);
check(result.error === 0 && result.linearError === 0, "GL 오류 없음 (" + result.error + ", " + result.linearError + ")");
check(result.off === 0, "끈 값은 화소가 그대로 (" + result.off + " 화소 다름)");
for (let index = 0; index < 3; ++index) {
	checkPixel(result.plainProbes[index], lineBytes, "칸 " + index + " 탐침은 선 색");
}
check(result.widthVisible > 0, "굵기 텍스처, 색 텍스처, 바탕색이 화면을 바꿈");
checkPixel(result.widthProbes[0], result.background, "굵기 텍스처 R 0 은 선이 사라져 바탕 색");
const colorTexel = [128 / 255, 1, 64 / 255];
checkPixel(result.widthProbes[1], lineColor.map((value, index) => toByte(value * colorTexel[index])), "색 텍스처는 선 색에 곱함");
checkPixel(result.widthProbes[2], lineColor.map((value, index) => toByte(value * gray * colorTexel[index])), "바탕색 곱하기 뒤에 색 텍스처를 곱함");
checkPixel(result.baseProbes[0], lineColor.map((value) => toByte(value * gray)), "multiply 몫 1 은 선 색 x 바탕");
checkPixel(result.baseProbes[1], lineColor.map((value) => toByte(value * mix(1, gray, 0.5))), "multiply 몫 0.5 는 선 색 x mix(1, 바탕, 0.5)");
checkPixel(result.baseProbes[2], lineColor.map(() => toByte(gray * 0.42)), "replace 몫 1 배 0.42 는 바탕 x 0.42");
const tint = [1, 0.5, 0.5];
checkPixel(result.baseTintProbes[0], lineColor.map((value, index) => toByte(value * gray * tint[index])), "틴트는 바탕에 곱함");
const baseTexel = [1, 128 / 255, 0];
checkPixel(result.baseTintProbes[1], lineColor.map((value, index) => toByte(value * gray * baseTexel[index])), "바탕색 텍스처는 바탕에 곱함");
checkPixel(result.baseTintProbes[2], lineColor.map((value) => toByte(mix(value, gray, 0.5))), "replace 몫 0.5 배 1 은 mix(선 색, 바탕, 0.5)");
for (let index = 0; index < 3; ++index) {
	checkPixel(result.linearPlainProbes[index], lineBytes, "선형 색 공간 칸 " + index + " 탐침은 선 색");
}
checkPixel(result.linearBaseProbes[0], lineColor.map((value) => toByte(toSrgb(toLinear(value) * toLinear(gray)))), "선형 색 공간 multiply 는 선형으로 곱해 sRGB 로");
check(result.pairOff === 0, "깊이 밀기 배 0 은 깊이 밀기 없는 모형과 화소가 같음 (" + result.pairOff + " 화소 다름)");
check(result.pairDepthVisible > 0, "깊이 밀기가 화면을 바꿈 (" + result.pairDepthVisible + " 화소)");
checkPixel(result.pairPlainProbes[0], lineBytes, "깊이 밀기 없으면 큰 구 몸 위에 작은 구의 안쪽 선");
checkPixel(result.pairPlainProbes[1], lineBytes, "깊이 밀기 없으면 바탕 위에 작은 구의 바깥 선");
checkPixel(result.pairDepthProbes[0], result.pairBodyProbe, "깊이 밀기로 안쪽 선이 사라져 큰 구 몸 화소");
checkPixel(result.pairDepthProbes[1], lineBytes, "깊이 밀기에도 바탕 위의 바깥 선은 남음");
check(result.depthDataLength[0] > 0 && result.depthDataLength[0] === result.depthDataLength[1] && result.depthDataDifference === 0, "GLB 의 꼭짓점 색 깊이 밀기 배열이 MeshBuilder 의 것과 같음 (" + result.depthDataLength.join(", ") + ", 다른 값 " + result.depthDataDifference + ")");
check(result.glbDifference === 0, "GLB 로 지은 모형과 MeshBuilder 로 지은 모형의 화소가 같음 (" + result.glbDifference + " 화소 다름)");
const [, plainBytes, instanceBlendBytes, blendBytes, deletedBytes] = result.colorByteList;
check(instanceBlendBytes - plainBytes === result.colorVertexCount * 12, "바탕색을 처음 섞을 때 껍데기 점마다 12 바이트를 올림 (" + (instanceBlendBytes - plainBytes) + " 바이트, 점 " + result.colorVertexCount + " 개)");
check(blendBytes === instanceBlendBytes, "껍데기 꼭짓점 색은 한 번만 올림 (" + instanceBlendBytes + ", " + blendBytes + ")");
check(deletedBytes === 0, "모형과 인스턴스 버퍼를 지우면 껍데기 꼭짓점 색 버퍼도 지워짐 (" + deletedBytes + " 바이트 남음)");
checkPixel(result.colorProbes[0], lineColor.map((value) => toByte(value * gray)), "두 색 모형의 회색 부품");
checkPixel(result.colorProbes[2], lineColor.map((value, index) => toByte(value * baseTexel[index])), "두 색 모형의 주황 부품");
check(result.colorDifferences[0] === 0, "인스턴스 버퍼로 그린 것과 화소가 같음 (" + result.colorDifferences[0] + " 화소 다름)");
check(result.colorDifferences[1] === 0, "색을 올리기 전에 지은 버텍스 어레이로도 같은 색 (" + result.colorDifferences[1] + " 화소 다름)");
check(result.colorDifferences[2] === 0, "두 색 부품을 따로 지은 것과 화소가 같음 (" + result.colorDifferences[2] + " 화소 다름)");
check(result.colorDifferences[3] === 0, "점마다 다른 색을 줄여 들고 있던 것과 그대로 들고 있던 것의 화소가 같음 (" + result.colorDifferences[3] + " 화소 다름)");
checkPixel(result.vertexColorProbe, [26, 101, 61], "점마다 다른 색 껍데기의 탐침");
console.log("toonoutlinefeatureschrome 통과 (" + checkCount + " 건 확인)");

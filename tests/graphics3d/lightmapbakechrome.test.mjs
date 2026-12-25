//==============================================================================
// 구운 라이트맵을 읽어 그리는 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/lightmapbakechrome.test.mjs)
// - 장면은 lightmaproom.mjs 의 붉은 방과 푸른 방이고, 구운 파일은 굽는 도구(러스트 저장소의 tools/lightbaker)가 낸 testdata/lightmaproom 이다. 러스트 판도 바이트까지 같은 파일을 읽는다.
// - 1. 화소와 CPU 답: 물체를 모두 흰 재질로 그리면 화소가 그 자리가 받는 빛이다. 라이트맵을 거치지 않고 표본 65536 개로 잰 답(points.json)과 견준다.
// - 2. 어느 길로 읽어도 같다: 실수 파일과 RGBM 그림, Lit 과 툰.
// - 3. 두 번 더하지 않는다: 직접까지 구운 등은 라이트맵을 받는 물체에 실시간으로 더해지지 않는다. (등을 장면에서 빼도 화소가 같다)
//   같은 등을 실시간으로 비춘 바닥도 거리 제곱과 코사인의 식이라, 구운 직접 빛과 잣대가 같다.
// - 4. 구운 라이트 프로브: 왼쪽 방의 공은 붉은 쪽이 붉고 오른쪽 방의 공은 푸른 쪽이 푸르다. 벽 속의 프로브는 막혔다.
// - 5. 펼친 모형: 갈라진 꼭짓점이 원래 꼭짓점의 값을 가진다. 물체마다의 자리가 서로 겹치지 않는다.
// - 환경 변수 LIGHTMAP_CAPTURE_PATH 를 주면 그 폴더에 켠 것과 끈 것의 화면을 PNG 와 실수 화소로 쓴다. (두 엔진 견주기와 눈으로 보기)
// - 러스트 판(vanilla-engine) tests/lightmapbake.rs 가 같은 장면과 같은 기준이다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const dataPath = path.join(repositoryPath, "tests/graphics3d/testdata/lightmaproom");
const capturePath = process.env.LIGHTMAP_CAPTURE_PATH ?? null;
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>lightmapbake</title><body><canvas id=\"canvas\" width=\"64\" height=\"64\"></canvas></body>");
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
const pageErrorList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
			pageErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async (isCaptured) => {
		const vanilla = await import("/import.js");
		const { createRoomArrays, applyRoomLights } = await import("/tests/graphics3d/lightmaproom.mjs");
		const { ToonRenderer, LitMaterial, LightmapBake, DrawQueue3D, Matrix4, MeshBuilder, Vector3, createSphereGeometry, VERTEX_FLOAT_COUNT } = vanilla;
		const folder = "/tests/graphics3d/testdata/lightmaproom/";
		const room = await (await fetch(folder + "room.json")).json();
		const { width, height } = room.camera;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false });
		gl.getExtension("EXT_color_buffer_float");
		const colorTexture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, colorTexture);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
		const depthRenderbuffer = gl.createRenderbuffer();
		gl.bindRenderbuffer(gl.RENDERBUFFER, depthRenderbuffer);
		gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
		const framebuffer = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTexture, 0);
		gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRenderbuffer);
		const renderer = new ToonRenderer(gl);
		renderer.setHdrOutput(true);
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		applyRoomLights(vanilla, room, lightEnvironment);
		const jsonText = await (await fetch(folder + "lightmap.json")).text();
		const readFile = async (fileName) => new Uint8Array(await (await fetch(folder + fileName)).arrayBuffer());
		const bake = await LightmapBake.createFromFiles(gl, jsonText, readFile);
		const rgbmBake = await LightmapBake.createFromFiles(gl, jsonText, readFile, { isHdr: false });
		const sourceTable = createRoomArrays(vanilla, room);
		const arraysTable = new Map(room.objects.map((object) => [object.name, bake.readMeshArrays(object.name, sourceTable.get(object.name))]));
		const meshTable = new Map(room.objects.map((object) => [object.name, renderer.createMesh(arraysTable.get(object.name))]));
		const materialTable = new Map(room.objects.map((object) => [object.name, new LitMaterial({ baseColorFactor: object.color, metallicFactor: 0, roughnessFactor: 1 })]));
		const whiteMaterial = new LitMaterial({ metallicFactor: 0, roughnessFactor: 1 });
		const camera = room.camera;
		const viewMatrix = Matrix4.createLookAt(Vector3.create(...camera.position), Vector3.create(...camera.target), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(camera.fieldOfView, width / height, camera.nearDistance, camera.farDistance);
		const drawRoom = (readOptions, drawExtra = null) => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			const queue = new DrawQueue3D();
			for (const object of room.objects) {
				queue.addMesh(meshTable.get(object.name), Matrix4.createIdentity(), { ...bake.readDrawOptions(object.name), ...readOptions(object.name) });
			}
			if (drawExtra !== null) {
				drawExtra(queue);
			}
			queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			const pixels = new Float32Array(width * height * 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
			return pixels;
		};
		const readDifference = (first, second) => first.reduce((worst, value, index) => (index % 4 === 3 ? worst : Math.max(worst, Math.abs(value - second[index]))), 0);
		const output = {};

		// 1. 화소와 CPU 답. (자리마다 화면 자리로 옮겨 그 화소를 읽는다)
		lightEnvironment.setLightmaps(bake.getLightmaps());
		const whitePixels = drawRoom(() => ({ material: whiteMaterial }));
		const viewProjectionMatrix = Matrix4.createPerspective(camera.fieldOfView, width / height, camera.nearDistance, camera.farDistance);
		viewProjectionMatrix.multiply(viewMatrix);
		const elements = viewProjectionMatrix.getElements();
		const points = await (await fetch(folder + "points.json")).json();
		output.pointList = points.map((point) => {
			const clip = [0, 1, 3].map((row) => elements[row] * point.position[0] + elements[4 + row] * point.position[1] + elements[8 + row] * point.position[2] + elements[12 + row]);
			const column = Math.floor((clip[0] / clip[2] * 0.5 + 0.5) * width);
			const row = Math.floor((clip[1] / clip[2] * 0.5 + 0.5) * height);
			return { ...point, column, row, color: Array.from(whitePixels.slice((row * width + column) * 4, (row * width + column) * 4 + 3)) };
		});

		// 2. RGBM 과 툰.
		lightEnvironment.setLightmaps(rgbmBake.getLightmaps());
		output.rgbmRange = rgbmBake.getLightmaps()[0].getRgbmRange();
		output.rgbmDifference = readDifference(whitePixels, drawRoom(() => ({ material: whiteMaterial })));
		lightEnvironment.setLightmaps(bake.getLightmaps());
		renderer.getLightSet().getLightResponse().setLightmapDiffuse(true);
		output.toonDifference = readDifference(whitePixels, drawRoom(() => ({})));
		renderer.getLightSet().getLightResponse().setLightmapDiffuse(false);

		// 3. 두 번 더하지 않기.
		const litPixels = drawRoom((name) => ({ material: materialTable.get(name) }));
		lightEnvironment.setPointLights([]);
		output.unlitDifference = readDifference(litPixels, drawRoom((name) => ({ material: materialTable.get(name) })));
		applyRoomLights(vanilla, room, lightEnvironment);
		lightEnvironment.setLightmaps([]);
		const realtimeWhitePixels = drawRoom(() => ({ material: whiteMaterial }));
		lightEnvironment.setLightmaps(bake.getLightmaps());
		output.pointList.forEach((point) => {
			point.realtimeColor = Array.from(realtimeWhitePixels.slice((point.row * width + point.column) * 4, (point.row * width + point.column) * 4 + 3));
			point.formula = [0, 1, 2].map((channel) => room.lights.reduce((sum, light) => {
				const offset = light.position.map((value, axis) => value - point.position[axis]);
				const distance = Math.hypot(...offset);
				const cosine = offset.reduce((total, value, axis) => total + value / distance * point.normal[axis], 0);
				return sum + light.color[channel] * light.intensity * Math.max(cosine, 0) / distance ** 2;
			}, room.skyColor[channel]));
		});

		// 4. 구운 프로브. (방마다 가운데의 작은 공)
		const probeSphereBuilder = new MeshBuilder();
		probeSphereBuilder.addPart(createSphereGeometry(0.3, 48, 32), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const probeSphereMesh = renderer.createMesh(probeSphereBuilder.readArrays());
		lightEnvironment.setLightProbes(bake.getLightProbes());
		const probeCenterList = [[-3.2, 1, 0.8], [3.2, 1, 0.8]];
		const probePixels = drawRoom((name) => ({ material: materialTable.get(name) }), (queue) => {
			for (const center of probeCenterList) {
				queue.addMesh(probeSphereMesh, Matrix4.createTranslation(...center), { material: whiteMaterial });
			}
		});
		output.probeColorList = probeCenterList.map((center) => [-0.21, 0, 0.21].map((offset) => {
			const position = [center[0] + offset, center[1], center[2] + 0.21];
			const clip = [0, 1, 3].map((row) => elements[row] * position[0] + elements[4 + row] * position[1] + elements[8 + row] * position[2] + elements[12 + row]);
			const index = (Math.floor((clip[1] / clip[2] * 0.5 + 0.5) * height) * width + Math.floor((clip[0] / clip[2] * 0.5 + 0.5) * width)) * 4;
			return Array.from(probePixels.slice(index, index + 3));
		}));
		output.probeExpectedList = probeCenterList.map((center) => [-1, 0, 1].map((side) => bake.getLightProbes().readHarmonics(center).readIrradiance([side * Math.SQRT1_2, 0, side === 0 ? 1 : Math.SQRT1_2])));
		output.hasBakedLights = bake.getLightProbes().hasBakedLights();
		output.blockedList = Array.from({ length: bake.getLightProbes().getProbeCount() }, (value, index) => index).filter((index) => bake.getLightProbes().isProbeBlocked(index)).map((index) => bake.getLightProbes().getProbePosition(index));

		// 5. 펼친 모형.
		output.unwrapList = room.objects.map((object) => {
			const source = sourceTable.get(object.name);
			const arrays = arraysTable.get(object.name);
			const isSame = arrays.indexData.every((index, position) => {
				const sourceIndex = source.indexData[position];
				for (let offset = 0; offset < VERTEX_FLOAT_COUNT; ++offset) {
					if (arrays.vertexData[index * VERTEX_FLOAT_COUNT + offset] !== source.vertexData[sourceIndex * VERTEX_FLOAT_COUNT + offset]) {
						return false;
					}
				}
				return true;
			});
			const [scaleU, scaleV, offsetU, offsetV] = bake.readDrawOptions(object.name).lightmapScaleOffset;
			const uList = Array.from(arrays.uv1Data).filter((value, index) => index % 2 === 0).map((value) => value * scaleU + offsetU);
			const vList = Array.from(arrays.uv1Data).filter((value, index) => index % 2 === 1).map((value) => value * scaleV + offsetV);
			return { name: object.name, isSame, hasUv1: arrays.uv1Data.length === arrays.vertexData.length / VERTEX_FLOAT_COUNT * 2, bounds: [Math.min(...uList), Math.min(...vList), Math.max(...uList), Math.max(...vList)] };
		});
		output.isEmptyForUnknown = Object.keys(bake.readDrawOptions("nothing")).length === 0 && bake.getObjectNameList().join() === room.objects.map((object) => object.name).join();
		output.glError = gl.getError();

		// 켠 것과 끈 것의 화면.
		if (isCaptured) {
			lightEnvironment.setLightProbes(null);
			lightEnvironment.setLightmaps([]);
			const realtimePixels = drawRoom((name) => ({ material: materialTable.get(name) }));
			output.captureTable = { on: Array.from(litPixels), off: Array.from(realtimePixels), white: Array.from(whitePixels) };
			output.size = [width, height];
		}
		return output;
	}, capturePath !== null);
}
finally {
	await browser.close();
	server.close();
}
checkEqual(pageErrorList.join("\n"), "", "크롬 콘솔 오류 없음");

if (capturePath !== null) {
	const zlib = await import("node:zlib");
	fs.mkdirSync(capturePath, { recursive: true });
	const [width, height] = result.size;
	for (const [name, pixels] of Object.entries(result.captureTable)) {
		fs.writeFileSync(path.join(capturePath, `js_${name}.f32`), Buffer.from(new Float32Array(pixels).buffer));
		const rowList = [];
		for (let row = height - 1; row >= 0; --row) {
			const line = Buffer.alloc(1 + width * 3);
			for (let column = 0; column < width; ++column) {
				for (let channel = 0; channel < 3; ++channel) {
					const value = Math.min(Math.max(pixels[(row * width + column) * 4 + channel], 0), 1);
					line[1 + column * 3 + channel] = Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
				}
			}
			rowList.push(line);
		}
		const createChunk = (type, data) => {
			const body = Buffer.concat([Buffer.from(type), data]);
			const chunk = Buffer.alloc(body.length + 8);
			chunk.writeUInt32BE(data.length, 0);
			body.copy(chunk, 4);
			chunk.writeUInt32BE(zlib.crc32(body), body.length + 4);
			return chunk;
		};
		const header = Buffer.alloc(13);
		header.writeUInt32BE(width, 0);
		header.writeUInt32BE(height, 4);
		header.set([8, 2, 0, 0, 0], 8);
		fs.writeFileSync(path.join(capturePath, `js_${name}.png`), Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), createChunk("IHDR", header), createChunk("IDAT", zlib.deflateSync(Buffer.concat(rowList))), createChunk("IEND", Buffer.alloc(0))]));
	}
}

let worstError = 0;
for (const point of result.pointList) {
	point.color.forEach((value, channel) => {
		const expected = point.irradiance[channel];
		const error = Math.abs(value - expected) / Math.max(expected, 0.05);
		worstError = Math.max(worstError, error);
		check(error < 0.06, `${point.object} 의 자리 ${point.position}: 화소와 CPU 답 (${value.toFixed(4)}, 답 ${expected.toFixed(4)}, 채널 ${channel})`);
	});
}
for (const point of result.pointList.filter((point) => point.object === "floor")) {
	point.realtimeColor.forEach((value, channel) => check(Math.abs(value / point.formula[channel] - 1) < 0.12, `바닥 ${point.position} 의 실시간 빛은 식의 값 (${value}, 식 ${point.formula[channel]})`));
}
console.log(`화소와 CPU 답의 가장 큰 어긋남 ${(worstError * 100).toFixed(2)} %`);
check(result.rgbmRange > 1, `RGBM 의 범위 ${result.rgbmRange}`);
check(result.rgbmDifference < 0.02 * Math.max(1, result.rgbmRange), `RGBM 그림과 실수 파일의 차이 ${result.rgbmDifference}`);
check(result.toonDifference < 0.02, `툰과 Lit 의 차이 ${result.toonDifference}`);
check(result.unlitDifference < 1e-4, `구운 등은 실시간으로 더해지지 않는다 (${result.unlitDifference})`);
check(result.hasBakedLights, "직접까지 구운 빛이 든 프로브");
check(result.blockedList.length > 0 && result.blockedList.every((position) => Math.abs(position[0]) < 0.2 || (position[0] < -1.6 && position[1] < 1.5) || position[0] > 1), `막힌 프로브는 벽과 물체 속이다 (${JSON.stringify(result.blockedList)})`);
result.probeColorList.forEach((colorList, room) => {
	colorList.forEach((color, side) => {
		color.forEach((value, channel) => checkNear(value, result.probeExpectedList[room][side][channel], 0.06 * Math.max(1, result.probeExpectedList[room][side][channel]), `방 ${room} 의 공, 옆 ${side}, 채널 ${channel}`));
	});
});
check(result.probeColorList[0][0][0] / result.probeColorList[0][0][2] > result.probeColorList[0][2][0] / result.probeColorList[0][2][2], "왼쪽 방의 공은 왼쪽이 더 붉다");
check(result.probeColorList[1][2][2] / result.probeColorList[1][2][0] > result.probeColorList[1][0][2] / result.probeColorList[1][0][0], "오른쪽 방의 공은 오른쪽이 더 푸르다");
for (const { name, isSame, hasUv1 } of result.unwrapList) {
	check(isSame && hasUv1, `펼친 모형 ${name} 은 원래 꼭짓점의 값을 가진다`);
}
result.unwrapList.forEach((first, index) => {
	for (const second of result.unwrapList.slice(index + 1)) {
		check(first.bounds[2] <= second.bounds[0] || second.bounds[2] <= first.bounds[0] || first.bounds[3] <= second.bounds[1] || second.bounds[3] <= first.bounds[1], `${first.name} 과 ${second.name} 의 자리가 겹치지 않는다`);
	}
});
// 구울 장면 자료의 이음매 맞추기 칸. (처음이 켬이고 물체마다 끈다)
const { LightBakeScene, Matrix4 } = await import("../../import.js");
const seamScene = new LightBakeScene();
for (const options of [{}, { stitchesLightmapSeams: false }]) {
	seamScene.addObject("object", "mesh", Matrix4.createIdentity(), { isLightmapStatic: true, ...options });
}
checkEqual(JSON.parse(seamScene.toJsonText()).objects.map((object) => object.stitchesLightmapSeams).join(), "true,false", "이음매 맞추기 칸");
// 굽기 설정은 다시 부르면 통째로 바뀐다. (러스트 판과 같다, 주지 않은 칸은 도구의 처음 값)
seamScene.setSettings({ sampleCount: 64 });
seamScene.setSettings({ bounceCount: 2 });
checkEqual(JSON.stringify(JSON.parse(seamScene.toJsonText()).settings), JSON.stringify({ bounceCount: 2 }), "다시 부른 굽기 설정");
check(result.isEmptyForUnknown, "없는 물체는 빈 꼴, 이름은 구운 차례");
checkEqual(result.glError, 0, "GL 오류 없음");
finish("구운 라이트맵 그리기");

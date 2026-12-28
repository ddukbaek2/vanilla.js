//==============================================================================
// 뿌리기가 점광을 칸마다 고르는지의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/foliagelightschrome.test.mjs)
// - 1. 등불 49 개를 띄엄띄엄 둔 풀밭이 낱개로 그린 것(저마다 고른 빛)과 같은 화면이고, 등불마다 그 아래가 밝다. (툰, Lit, 정점 조각을 단 툰) Unlit 은 빛을 받지 않는다.
// - 2. 드로우콜 수는 빛이 하나일 때와 같다. 부분 둘(줄기와 잎)은 번호 버퍼 하나를 같이 쓴다.
// - 3. 가만히 있으면 다시 올리지 않는다. 밝기만 바뀌거나 렌더 원점만 옮겨도 올리지 않고, 빛이 옮겨지거나 칸이 달라지면 올린다.
// - 4. 빛이 여덟 이하면 번호 목록의 셰이더도 번호 버퍼도 없다.
// - 5. 옮긴 뿌리기, 카메라 상대 그리기, 바람, 빛 수 한도.
// - 6. 짓는 동안 대신 그리는 몸도 그린다.
// - 7. 칸마다 고른 번호는 러스트 시험(src/graphics3d/foliage3d.rs 의 gltests)과 같은 표다. (foliagelights.json, --write 로 다시 쓴다)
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

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>foliagelights</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
	result = await page.evaluate(async () => {
		const { Foliage3D, FoliageData, ToonRenderer, ToonMaterial, DrawQueue3D, RenderTarget, Camera3D, Vector3, Matrix4, MeshBuilder, LitMaterial, UnlitMaterial, createGrassTuftArrays, createFacetedChunkGeometry } = await import("/import.js");
		const WIDTH = 320;
		const HEIGHT = 240;
		const LIGHT_LOCATION = 15; // 뿌리기의 번호 어트리뷰트 자리.
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const shaderSourceList = [];
		const originalShaderSource = gl.shaderSource.bind(gl);
		gl.shaderSource = (shader, source) => {
			shaderSourceList.push(source);
			originalShaderSource(shader, source);
		};
		// 정점 버퍼에 올린 것. (바이트 수와 마지막 자료)
		let uploadList = [];
		const originalBufferData = gl.bufferData.bind(gl);
		gl.bufferData = (bufferTarget, data, ...rest) => {
			if (bufferTarget === gl.ARRAY_BUFFER && data !== null && data.length !== undefined) {
				uploadList.push(Array.from(data.slice(rest[1] ?? 0, (rest[1] ?? 0) + (rest[2] ?? data.length))));
			}
			originalBufferData(bufferTarget, data, ...rest);
		};
		const lightAttributeBuffers = new Set();
		const originalPointer = gl.vertexAttribPointer.bind(gl);
		gl.vertexAttribPointer = (location, ...rest) => {
			if (location === LIGHT_LOCATION) {
				lightAttributeBuffers.add(gl.getParameter(gl.ARRAY_BUFFER_BINDING));
			}
			originalPointer(location, ...rest);
		};
		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false);
		const target = new RenderTarget(gl, WIDTH, HEIGHT, true, { depthBits: 24 });
		const queue = new DrawQueue3D();
		const output = {};
		const camera = new Camera3D();
		camera.setPerspective(Math.PI / 3, 0.1, 1000);
		camera.setAspectRatio(WIDTH / HEIGHT);
		const look = (eye, at) => camera.lookAt(Vector3.create(...eye), Vector3.create(...at), Vector3.create(0, 0, -1));
		const drawQueue = () => {
			target.bind();
			gl.depthMask(true);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.draw(renderer, camera);
			const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
			target.resolve();
			gl.bindFramebuffer(gl.FRAMEBUFFER, target.getResolveFramebuffer());
			gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const compare = (first, second) => {
			let maximum = 0;
			let count = 0;
			for (let index = 0; index < first.length; ++index) {
				const difference = Math.abs(first[index] - second[index]);
				maximum = Math.max(maximum, difference);
				count += difference > 2 ? 1 : 0;
			}
			return { maximum: maximum, count: count };
		};
		// 월드 자리 둘레 화소의 가장 밝은 초록. (위에서 곧게 내려다보는 카메라, 화면의 위가 -z)
		const readBrightness = (pixels, x, z) => {
			const clip = camera.getViewProjectionMatrix().getElements();
			const w = clip[3] * x + clip[11] * z + clip[15];
			const column = Math.round(((clip[0] * x + clip[8] * z + clip[12]) / w * 0.5 + 0.5) * WIDTH);
			const row = Math.round(((clip[1] * x + clip[9] * z + clip[13]) / w * 0.5 + 0.5) * HEIGHT);
			let brightest = 0;
			for (let offsetY = -2; offsetY <= 2; ++offsetY) {
				for (let offsetX = -2; offsetX <= 2; ++offsetX) {
					brightest = Math.max(brightest, pixels[((row + offsetY) * WIDTH + column + offsetX) * 4 + 1]);
				}
			}
			return brightest;
		};
		renderer.setLight([-0.3, -1, -0.4], [0, 0, 0], [0.03, 0.03, 0.03], [0.03, 0.03, 0.03]);
		const rockBuilder = new MeshBuilder();
		rockBuilder.addPart(createFacetedChunkGeometry(0.45, [1, 0.8, 1.1, 0.9], [1.3, 0.8, 0.8]), Matrix4.createTranslation(0, 0.3, 0), "#ffffff", { hasOutline: false });
		const rockMesh = renderer.createMesh(rockBuilder.readArrays());
		const tuftMesh = renderer.createMesh(createGrassTuftArrays({ bladeWidth: 0.12, height: 0.7 }));
		// 풀밭 40 x 40. (1 미터마다 하나, 칸은 8 미터)
		const foliageData = FoliageData.create({ cellSize: 8 });
		foliageData.addType({ name: "a", levels: [{ endDistance: 500 }], fadeRatio: 0, shadowDistance: 0, windInfluence: 1 });
		for (let index = 0; index < 1600; ++index) {
			foliageData.addInstance(0, { position: [index % 40 - 19.5, 0, Math.floor(index / 40) - 19.5], widthScale: 1 + index % 3 * 0.1 });
		}
		// 등불 7 x 7. (6 미터마다, 넷에 하나는 내려 비추는 스포트라이트)
		const createLamps = (offset = [0, 0, 0]) => Array.from({ length: 49 }, (unused, index) => {
			const lamp = { position: [index % 7 * 6 - 18 + offset[0], 1.6 + offset[1], Math.floor(index / 7) * 6 - 18 + offset[2]], color: [1, 0.9 - index % 3 * 0.1, 0.6], intensity: 3, range: 2.8 };
			if (index % 4 === 1) {
				lamp.direction = [0, -1, 0];
				lamp.innerConeAngle = 0.5;
				lamp.outerConeAngle = 0.9;
			}
			return lamp;
		});
		const lampList = createLamps();
		const drawFoliage = (foliage) => {
			foliage.update(foliageData, camera);
			queue.clear();
			foliage.addToDrawQueue(queue);
			uploadList = [];
			const pixels = drawQueue();
			return { pixels: pixels, drawCallCount: renderer.getFrameStatistics().drawCallCount, culledPointLightCount: renderer.getFrameStatistics().culledPointLightCount, uploadList: uploadList.slice() };
		};
		const drawSingles = (parts, offset = [0, 0, 0]) => {
			queue.clear();
			for (const cell of foliageData.readTypeCells(0)) {
				for (let index = 0; index < cell.ids.length; ++index) {
					const matrix = Foliage3D.createInstanceMatrix(cell.values, index * 12);
					for (let axis = 0; axis < 3; ++axis) {
						matrix.getElements()[12 + axis] += offset[axis];
					}
					for (const part of parts) {
						queue.addMesh(part.mesh, matrix, { material: part.material });
					}
				}
			}
			return drawQueue();
		};

		// 4. 여덟 이하의 장면. (먼저 그려 셰이더 글을 본다)
		look([0, 38, 0], [0, 0, 0]);
		const litMaterial = new LitMaterial({ roughnessFactor: 0.8 });
		const toonMaterial = new ToonMaterial({ name: "foliageLightToon" });
		const chunkMaterial = new ToonMaterial({ name: "foliageLightChunk", vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.y *= 1.0; }" });
		const litFoliage = new Foliage3D(renderer);
		litFoliage.setTypeLevels(0, [[{ mesh: rockMesh, material: litMaterial }]]);
		renderer.setPointLights(lampList.slice(0, 8));
		const fewDraw = drawFoliage(litFoliage);
		output.few = { ...compare(fewDraw.pixels, drawSingles([{ mesh: rockMesh, material: litMaterial }])), listSourceCount: shaderSourceList.filter((source) => source.includes("pointLightList")).length, lightAttributeCount: lightAttributeBuffers.size, uploadCount: fewDraw.uploadList.length };

		// 1, 2. 등불 49 개.
		output.materialList = [];
		for (const [name, material] of [["lit", litMaterial], ["toon", toonMaterial], ["toonChunk", chunkMaterial], ["unlit", new UnlitMaterial()]]) {
			const foliage = new Foliage3D(renderer);
			foliage.setTypeLevels(0, [[{ mesh: rockMesh, material: material }]]);
			renderer.setPointLights(lampList.slice(0, 1));
			const single = drawFoliage(foliage);
			renderer.setPointLights(lampList);
			const listed = drawFoliage(foliage);
			output.materialList.push({ name: name, ...compare(listed.pixels, drawSingles([{ mesh: rockMesh, material: material }])), drawCallCount: listed.drawCallCount, singleDrawCallCount: single.drawCallCount, darkLampCount: lampList.filter((lamp) => readBrightness(listed.pixels, lamp.position[0], lamp.position[2]) < 60).length });
			foliage.destroy();
		}
		// 부분 둘이 번호 버퍼 하나를 쓴다.
		const partsFoliage = new Foliage3D(renderer);
		const parts = [{ mesh: rockMesh, material: litMaterial }, { mesh: tuftMesh, material: toonMaterial }];
		partsFoliage.setTypeLevels(0, [parts]);
		lightAttributeBuffers.clear();
		const partsDraw = drawFoliage(partsFoliage);
		output.parts = { ...compare(partsDraw.pixels, drawSingles(parts)), drawCallCount: partsDraw.drawCallCount, uploadCount: partsDraw.uploadList.filter((data) => data.length === 1600 * 4).length, bufferCount: lightAttributeBuffers.size };

		// 3. 올리기.
		const firstDraw = drawFoliage(litFoliage);
		output.firstUploadLengths = firstDraw.uploadList.map((data) => data.length);
		output.culledPointLightCount = firstDraw.culledPointLightCount;
		output.stillUploadCount = drawFoliage(litFoliage).uploadList.length;
		renderer.setPointLights(lampList.map((lamp) => ({ ...lamp, intensity: lamp.intensity * 0.5 })));
		const dimmed = drawFoliage(litFoliage);
		output.dimUploadCount = dimmed.uploadList.length;
		output.dimDifference = compare(dimmed.pixels, firstDraw.pixels).count;
		renderer.setPointLights(lampList.map((lamp) => ({ ...lamp, position: [lamp.position[0] + 3, lamp.position[1], lamp.position[2]] })));
		const moved = drawFoliage(litFoliage);
		output.movedUploadCount = moved.uploadList.length;
		output.moved = compare(moved.pixels, drawSingles([{ mesh: rockMesh, material: litMaterial }]));
		renderer.setPointLights(lampList);
		drawFoliage(litFoliage);
		look([0, 5, 14], [0, 0, 2]);
		const near = drawFoliage(litFoliage);
		output.nearUploadLengths = near.uploadList.map((data) => data.length);
		output.near = compare(near.pixels, drawSingles([{ mesh: rockMesh, material: litMaterial }]));
		output.nearInstanceCount = litFoliage.getStatistics().instanceCount;
		look([0, 38, 0], [0, 0, 0]);

		// 7. 칸마다 고른 번호의 표. (칸의 차례, 첫 심은 것의 번호 넷)
		const tableDraw = drawFoliage(litFoliage);
		const tableData = tableDraw.uploadList.find((data) => data.length === 1600 * 4) ?? new Array(1600 * 4).fill(4095 + 4095 * 4096);
		output.table = [];
		let instanceOffset = 0;
		for (const cell of foliageData.readTypeCells(0)) {
			const values = tableData.slice(instanceOffset * 4, instanceOffset * 4 + 4);
			output.table.push(values.flatMap((value) => [value % 4096, Math.floor(value / 4096)]).filter((index) => index !== 4095));
			for (let index = 0; index < cell.ids.length * 4; ++index) {
				if (tableData[instanceOffset * 4 + index] !== values[index % 4]) {
					throw new Error("one cell has two lists");
				}
			}
			instanceOffset += cell.ids.length;
		}

		// 5. 옮긴 뿌리기와 카메라 상대 그리기. (옮긴 것이 원점의 것과 같은 화면)
		const reference = drawFoliage(litFoliage).pixels;
		const farOffset = [64, 4, -32];
		litFoliage.setPosition(...farOffset);
		renderer.setPointLights(createLamps(farOffset));
		look([farOffset[0], farOffset[1] + 38, farOffset[2]], farOffset);
		output.offset = compare(drawFoliage(litFoliage).pixels, reference);
		renderer.setCameraRelativeRendering(true);
		output.relative = compare(drawFoliage(litFoliage).pixels, reference);
		look([farOffset[0] + 0.25, farOffset[1] + 38, farOffset[2]], [farOffset[0] + 0.25, farOffset[1], farOffset[2]]);
		const shifted = drawFoliage(litFoliage);
		output.relativeUploadCount = shifted.uploadList.length;
		output.relativeSingle = compare(shifted.pixels, drawSingles([{ mesh: rockMesh, material: litMaterial }], farOffset));
		renderer.setCameraRelativeRendering(false);
		litFoliage.setPosition(0, 0, 0);
		look([0, 38, 0], [0, 0, 0]);
		renderer.setPointLights(lampList);
		drawFoliage(litFoliage);
		// 바람. (경계가 넓어질 뿐 화면은 그대로 밝다)
		litFoliage.setWind({ direction: 0, strength: 0.4, speed: 1 });
		litFoliage.setTime(1);
		const windy = drawFoliage(litFoliage).pixels;
		output.windDarkLampCount = lampList.filter((lamp) => readBrightness(windy, lamp.position[0], lamp.position[2]) < 60).length;
		litFoliage.setTime(2);
		output.windUploadCount = drawFoliage(litFoliage).uploadList.length;
		litFoliage.setWind(null);
		// 빛 수 한도.
		renderer.getLightSet().getLightEnvironment().setPointLightLimit(1);
		output.limitedLengths = drawFoliage(litFoliage).uploadList.filter((data) => data.length === 6400).map((data) => data.reduce((maximum, value, index) => index % 4 === 0 ? maximum : Math.min(maximum, value), Infinity));
		renderer.getLightSet().getLightEnvironment().setPointLightLimit(8);
		output.restored = compare(drawFoliage(litFoliage).pixels, reference);

		// 6. 짓는 동안.
		const asyncRenderer = new ToonRenderer(gl);
		asyncRenderer.setLight([-0.3, -1, -0.4], [0, 0, 0], [0.03, 0.03, 0.03], [0.03, 0.03, 0.03]);
		asyncRenderer.setPointLights(lampList);
		const asyncMesh = asyncRenderer.createMesh(rockBuilder.readArrays());
		const asyncFoliage = new Foliage3D(asyncRenderer);
		asyncFoliage.setTypeLevels(0, [[{ mesh: asyncMesh }]]);
		output.asyncBrightList = [];
		for (let frame = 0; frame < 60; ++frame) {
			asyncFoliage.update(foliageData, camera);
			queue.clear();
			asyncFoliage.addToDrawQueue(queue);
			target.bind();
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.draw(asyncRenderer, camera);
			const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
			target.resolve();
			gl.bindFramebuffer(gl.FRAMEBUFFER, target.getResolveFramebuffer());
			gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			output.asyncBrightList.push(lampList.filter((lamp) => readBrightness(pixels, lamp.position[0], lamp.position[2]) >= 60).length);
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		litFoliage.destroy();
		partsFoliage.destroy();
		output.error = gl.getError();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}
if (process.argv.includes("--print")) {
	console.log(JSON.stringify(result, null, "\t"));
}
checkEqual(consoleErrorList.join("\n"), "", "콘솔 오류");
check(result.few.count === 0, "여덟 이하는 낱개와 같은 화면");
checkEqual(result.few.listSourceCount, 0, "여덟 이하면 번호 목록의 셰이더가 없다");
checkEqual(result.few.lightAttributeCount, 0, "여덟 이하면 번호 버퍼가 없다");
for (const material of result.materialList) {
	checkEqual(material.count, 0, "낱개로 그린 것과 같은 화면 " + material.name + " (가장 큰 차이 " + material.maximum + ")");
	checkEqual(material.drawCallCount, material.singleDrawCallCount, "드로우콜 수가 그대로 " + material.name);
	checkEqual(material.darkLampCount, 0, "등불마다 그 아래가 밝다 " + material.name);
}
checkEqual(result.parts.bufferCount, 1, "번호 버퍼는 하나");
checkEqual(result.parts.count, 0, "부분 둘도 낱개와 같은 화면");
checkEqual(result.parts.drawCallCount, 2, "부분마다 그리기 한 번");
checkEqual(result.parts.uploadCount, 1, "부분 둘이 번호 버퍼 하나를 한 번 올린다");
checkEqual(result.stillUploadCount, 0, "가만히 있으면 올리지 않는다");
checkEqual(result.dimUploadCount, 0, "밝기만 바뀌면 올리지 않는다");
check(result.dimDifference > 0, "밝기는 화면에 든다");
checkEqual(result.movedUploadCount, 1, "빛이 옮겨지면 번호를 올린다");
checkEqual(result.moved.count, 0, "옮긴 뒤의 화면");
check(result.nearInstanceCount < 1600 && result.nearUploadLengths.includes(result.nearInstanceCount * 4), "칸이 달라지면 그 수만큼 올린다");
checkEqual(result.near.count, 0, "칸이 달라진 뒤의 화면");
check(result.culledPointLightCount >= 41, "거른 점광 수 (" + result.culledPointLightCount + ")");
checkEqual(result.offset.count, 0, "옮긴 뿌리기");
checkEqual(result.relative.count, 0, "카메라 상대 그리기");
checkEqual(result.relativeUploadCount, 0, "렌더 원점만 옮기면 올리지 않는다");
checkEqual(result.relativeSingle.count, 0, "카메라 상대 그리기에서 옮긴 카메라");
checkEqual(result.windDarkLampCount, 0, "바람이 불어도 등불마다 밝다");
checkEqual(result.windUploadCount, 0, "바람의 시각은 번호를 올리지 않는다");
check(result.limitedLengths.length === 1 && result.limitedLengths[0] === 4095 + 4095 * 4096, "한도 1 이면 칸마다 하나");
checkEqual(result.restored.maximum, 0, "되돌리면 처음 화면");
check(result.asyncBrightList.every((count) => count >= 1) && result.asyncBrightList.at(-1) === 49, "짓는 동안에도 그리고, 다 지으면 모두 밝다 (" + result.asyncBrightList[0] + ")");
const tablePath = path.join(repositoryPath, "tests/graphics3d/foliagelights.json");
if (process.argv.includes("--write")) {
	fs.writeFileSync(tablePath, "[\n" + result.table.map((row) => "\t" + JSON.stringify(row)).join(",\n") + "\n]\n");
}
checkEqual(JSON.stringify(result.table), JSON.stringify(JSON.parse(fs.readFileSync(tablePath, "utf8"))), "칸마다 고른 번호의 표");
checkEqual(result.error, 0, "GL 오류 없음");
finish("뿌리기의 점광 크롬");

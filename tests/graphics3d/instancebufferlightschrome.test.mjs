//==============================================================================
// 인스턴스 버퍼가 점광을 구역마다 고르는지의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/instancebufferlightschrome.test.mjs)
// - 1. setInstanceBufferPointLightCellSize 를 부른 버퍼 하나가 낱개로 그린 것(저마다 고른 빛)과 같은 화면이고 등불마다 그 아래가 밝다. (Lit, 툰, 선 번호가 있는 꼴) 부르지 않으면 전처럼 버퍼 전체로 고른다.
// - 2. 가만히 있거나 밝기만 바뀌면 번호를 다시 올리지 않는다. 인스턴스를 옮기거나 빛이 옮겨지면 올린다.
// - 3. worldOffset, 카메라 상대 그리기, 늘어난 버퍼, 껐다 켠 버퍼, 여덟 이하의 빛.
// - 4. 맞지 않는 꼴과 크기는 던진다.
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
		response.end("<!doctype html><title>instancebufferlights</title><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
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
		const { ToonRenderer, ToonMaterial, DrawQueue3D, RenderTarget, Camera3D, Vector3, Matrix4, MeshBuilder, LitMaterial, createFacetedChunkGeometry } = await import("/import.js");
		const WIDTH = 320;
		const HEIGHT = 240;
		const COUNT = 1600;
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		let uploadLengthList = [];
		const originalBufferData = gl.bufferData.bind(gl);
		gl.bufferData = (bufferTarget, data, ...rest) => {
			if (bufferTarget === gl.ARRAY_BUFFER && data !== null && data.length !== undefined) {
				uploadLengthList.push(rest[2] ?? data.length);
			}
			originalBufferData(bufferTarget, data, ...rest);
		};
		const renderer = new ToonRenderer(gl);
		renderer.setAsyncProgramBuild(false);
		renderer.setLight([-0.3, -1, -0.4], [0, 0, 0], [0.03, 0.03, 0.03], [0.03, 0.03, 0.03]);
		const target = new RenderTarget(gl, WIDTH, HEIGHT, true, { depthBits: 24 });
		const queue = new DrawQueue3D();
		const camera = new Camera3D();
		camera.setPerspective(Math.PI / 3, 0.1, 1000);
		camera.setAspectRatio(WIDTH / HEIGHT);
		const look = (x, y, z) => camera.lookAt(Vector3.create(x, y + 38, z), Vector3.create(x, y, z), Vector3.create(0, 0, -1));
		look(0, 0, 0);
		const drawQueue = () => {
			target.bind();
			gl.depthMask(true);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			uploadLengthList = [];
			queue.draw(renderer, camera);
			const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
			target.resolve();
			gl.bindFramebuffer(gl.FRAMEBUFFER, target.getResolveFramebuffer());
			gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const countDifference = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; ++index) {
				count += Math.abs(first[index] - second[index]) > 2 ? 1 : 0;
			}
			return count;
		};
		const builder = new MeshBuilder();
		builder.addPart(createFacetedChunkGeometry(0.45, [1, 0.8, 1.1, 0.9], [1.3, 0.8, 0.8]), Matrix4.createTranslation(0, 0.3, 0), "#ffffff", { hasOutline: false });
		const mesh = renderer.createMesh(builder.readArrays());
		// 돌 40 x 40. (줄 차례로 담아 구역의 차례와 다르다)
		const createMatrix = (index, offset = [0, 0, 0]) => Matrix4.createTranslation(index % 40 - 19.5 + offset[0], offset[1], Math.floor(index / 40) - 19.5 + offset[2]);
		const createLamps = (offset = [0, 0, 0]) => Array.from({ length: 49 }, (unused, index) => {
			const lamp = { position: [index % 7 * 6 - 18 + offset[0], 1.6 + offset[1], Math.floor(index / 7) * 6 - 18 + offset[2]], color: [1, 0.9 - index % 3 * 0.1, 0.6], intensity: 3, range: 2.8 };
			return index % 4 === 1 ? { ...lamp, direction: [0, -1, 0], innerConeAngle: 0.5, outerConeAngle: 0.9 } : lamp;
		});
		const createData = (layout, count = COUNT) => {
			const floatCount = layout.getFloatCount();
			const data = new Float32Array(floatCount * count);
			for (let index = 0; index < count; ++index) {
				data.set(createMatrix(index).getElements(), index * floatCount);
				if (layout.hasTint()) {
					data.set([1, 1, 1, 1, 1 + index % 100], index * floatCount + 16);
				}
			}
			return data;
		};
		const drawBuffer = (buffer, options, count = COUNT) => {
			queue.clear();
			queue.addMeshInstanceBuffer(mesh, buffer, count, options);
			return drawQueue();
		};
		const drawSingles = (options, offset = [0, 0, 0], count = COUNT) => {
			queue.clear();
			for (let index = 0; index < count; ++index) {
				queue.addMesh(mesh, createMatrix(index, offset), options);
			}
			return drawQueue();
		};
		const output = { materialList: [] };
		const layout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
		const lineLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }, { name: "instanceLineId", size: 1 }]);
		const litMaterial = new LitMaterial({ roughnessFactor: 0.8 });
		renderer.setPointLights(createLamps());

		// 1. 낱개와 같은 화면.
		for (const [name, material, instanceLayout] of [["lit", litMaterial, layout], ["toon", new ToonMaterial({ name: "instanceLightToon" }), layout], ["line", litMaterial, lineLayout]]) {
			const buffer = renderer.createInstanceBuffer(instanceLayout, createData(instanceLayout));
			const singles = drawSingles({ material: material });
			const whole = drawBuffer(buffer, { material: material });
			renderer.setInstanceBufferPointLightCellSize(buffer, 8);
			const cells = drawBuffer(buffer, { material: material });
			output.materialList.push({ name: name, cellDifference: countDifference(cells, singles), wholeDifference: countDifference(whole, singles), drawCallCount: renderer.getFrameStatistics().drawCallCount });
			renderer.setInstanceBufferPointLightCellSize(buffer, 0);
			output.materialList.at(-1).offDifference = countDifference(drawBuffer(buffer, { material: material }), whole);
			renderer.deleteInstanceBuffer(buffer);
		}

		// 2. 올리기.
		const options = { material: litMaterial };
		const buffer = renderer.createInstanceBuffer(layout, createData(layout), "dynamic");
		renderer.setInstanceBufferPointLightCellSize(buffer, 8);
		const reference = drawBuffer(buffer, options);
		output.firstUploadText = uploadLengthList.join();
		drawBuffer(buffer, options);
		output.stillUploadText = uploadLengthList.join();
		renderer.setPointLights(createLamps().map((lamp) => ({ ...lamp, intensity: 1.5 })));
		drawBuffer(buffer, options);
		output.dimUploadText = uploadLengthList.join();
		renderer.setPointLights(createLamps([3, 0, 0]));
		const moved = drawBuffer(buffer, options);
		output.movedUploadText = uploadLengthList.join();
		output.movedDifference = countDifference(moved, drawSingles(options));
		renderer.setPointLights(createLamps());
		// 첫 돌과 마지막 돌의 자리를 맞바꾼다. (구역의 수와 수마다의 인스턴스 수가 그대로여도 다시 올린다)
		renderer.updateInstanceBufferRange(buffer, 0, new Float32Array(createMatrix(COUNT - 1).getElements()));
		renderer.updateInstanceBufferRange(buffer, COUNT - 1, new Float32Array(createMatrix(0).getElements()));
		output.swapDifference = countDifference(drawBuffer(buffer, options), reference);
		output.swapUploadText = uploadLengthList.join();

		// 3. 옮김, 카메라 상대, 늘어난 버퍼, 껐다 켠 버퍼, 여덟 이하.
		const farOffset = [64, 4, -32];
		renderer.setPointLights(createLamps(farOffset));
		look(...farOffset);
		output.offsetDifference = countDifference(drawBuffer(buffer, { ...options, worldOffset: farOffset }), reference);
		renderer.setCameraRelativeRendering(true);
		output.relativeDifference = countDifference(drawBuffer(buffer, { ...options, worldOffset: farOffset }), reference);
		look(farOffset[0] + 0.25, farOffset[1], farOffset[2]);
		drawBuffer(buffer, { ...options, worldOffset: farOffset });
		output.relativeUploadText = uploadLengthList.join();
		renderer.setCameraRelativeRendering(false);
		look(0, 0, 0);
		renderer.setPointLights(createLamps());
		const growBuffer = renderer.createInstanceBuffer(layout, createData(layout, 400), "dynamic");
		renderer.setInstanceBufferPointLightCellSize(growBuffer, 8);
		output.smallDifference = countDifference(drawBuffer(growBuffer, options, 400), drawSingles(options, [0, 0, 0], 400));
		renderer.setInstanceBufferPointLightCellSize(growBuffer, 0);
		renderer.updateInstanceBuffer(growBuffer, createData(layout));
		drawBuffer(growBuffer, options);
		output.offError = gl.getError();
		renderer.setInstanceBufferPointLightCellSize(growBuffer, 4);
		output.growDifference = countDifference(drawBuffer(growBuffer, options), reference);
		renderer.setPointLights(createLamps().slice(0, 8));
		output.fewDifference = countDifference(drawBuffer(growBuffer, options), drawSingles(options));

		// 4. 맞지 않는 꼴과 크기.
		const readError = (action) => {
			try {
				action();
				return "";
			}
			catch (error) {
				return error.message;
			}
		};
		const offsetBuffer = renderer.createInstanceBuffer(renderer.createInstanceLayout([{ name: "instanceOffset", size: 3 }]), new Float32Array(3));
		const fullLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "first", size: 1 }, { name: "second", size: 1 }, { name: "third", size: 1 }]);
		const fullBuffer = renderer.createInstanceBuffer(fullLayout, new Float32Array(19));
		output.errorList = [() => renderer.setInstanceBufferPointLightCellSize(buffer, -1), () => renderer.setInstanceBufferPointLightCellSize(buffer, NaN), () => renderer.setInstanceBufferPointLightCellSize(offsetBuffer, 4), () => renderer.setInstanceBufferPointLightCellSize(fullBuffer, 4)].map((action) => readError(action) !== "");
		output.offText = readError(() => renderer.setInstanceBufferPointLightCellSize(fullBuffer, 0));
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
for (const material of result.materialList) {
	checkEqual(material.cellDifference, 0, "낱개로 그린 것과 같은 화면 " + material.name);
	check(material.wholeDifference > 1000, "구역을 정하지 않으면 버퍼 전체로 고른다 " + material.name);
	checkEqual(material.offDifference, 0, "0 이면 다시 버퍼 전체로 고른다 " + material.name);
	checkEqual(material.drawCallCount, 1, "그리기 한 번 " + material.name);
}
checkEqual(result.firstUploadText, "6400", "인스턴스마다 번호 넷을 한 번 올린다");
checkEqual(result.stillUploadText, "", "그대로면 올리지 않는다");
checkEqual(result.dimUploadText, "", "밝기만 바뀌면 올리지 않는다");
checkEqual(result.movedUploadText, "6400", "빛이 옮겨지면 올린다");
checkEqual(result.movedDifference, 0, "옮긴 빛도 낱개와 같은 화면");
checkEqual(result.swapDifference, 0, "맞바꾼 인스턴스도 같은 화면");
checkEqual(result.swapUploadText, "6400", "맞바꾸면 번호를 다시 올린다");
checkEqual(result.offsetDifference, 0, "worldOffset 으로 옮긴 버퍼");
checkEqual(result.relativeDifference, 0, "카메라 상대 그리기");
checkEqual(result.relativeUploadText, "", "렌더 원점만 옮기면 올리지 않는다");
checkEqual(result.smallDifference, 0, "작은 버퍼");
checkEqual(result.offError, 0, "끈 뒤 늘린 버퍼에 GL 오류가 없다");
checkEqual(result.growDifference, 0, "늘리고 다시 켠 버퍼");
checkEqual(result.fewDifference, 0, "여덟 이하의 빛");
checkEqual(result.errorList.join(), "true,true,true,true", "맞지 않는 꼴과 크기는 던진다");
checkEqual(result.offText, "", "0 은 어느 꼴이나 받는다");
checkEqual(result.error, 0, "GL 오류");
finish("인스턴스 버퍼의 점광 크롬");

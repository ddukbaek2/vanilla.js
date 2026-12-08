//==============================================================================
// 툰 물체별 빛 목록의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonpointlightcullchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 반지름이 작은 점광 셋(감쇠 0 창 지수 1, 기본 감쇠, 스포트라이트)과 반지름 없는 점광 하나 아래에
//   구 셋과 바닥을 그린다. 그리기 길은 넷: drawMesh, drawMeshInstanced, 영구 인스턴스 버퍼(drawMeshInstanceBuffer), 정점 조각으로 자리를 옮기는 머티리얼.
// - 같은 장면을 isCulled: false (물체별 빛 목록도 끔, 모든 점광을 돈다)로 그린 것과 화소가 바이트까지 같다.
// - 거른 수(getFrameStatistics().culledPointLightCount)가 그리기 길마다 맞다. (구마다 닿지 않는 빛, 인스턴스는 모든 인스턴스에서 닿지 않는 빛만,
//   정점 조각 머티리얼과 isCulled: false 는 0, 반지름 없는 빛은 거르지 않는다)
// - onBeforeDraw 로 닿는 빛의 비트를 억지로 켜면 화면이 바뀐다. (셰이더가 비트대로 빛을 건너뛴다)
// - GL 오류 없음.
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
const width = 320;
const height = 180;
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
		response.end("<!doctype html><title>point light cull</title><body><canvas id=\"canvas\" width=\"" + width + "\" height=\"" + height + "\"></canvas></body>");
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
	result = await page.evaluate(async (width, height) => {
		const { ToonRenderer, ToonMaterial, MeshBuilder, createSphereGeometry, createBoxGeometry, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(webGL2RenderingContext);
		renderer.setSunDirection([-0.3, -1, -0.4]);
		renderer.setLight([-0.3, -1, -0.4], [0.35, 0.35, 0.35], [0.15, 0.15, 0.18], [0.08, 0.08, 0.08]);
		renderer.setSpecular(0.5, 32, 0.2, [1, 1, 1]);
		// 점광 0 과 1 은 왼쪽과 오른쪽 구에만, 스포트라이트 2 는 가운데 구에만 닿는다. 점광 3 은 반지름이 없어 거르지 않는다.
		renderer.setPointLights([
			{ position: [-2, 0.6, 0.6], color: [1, 0.6, 0.3], intensity: 3, range: 1.2, decay: 0, rangeExponent: 1 },
			{ position: [2, 0.6, 0.6], color: [0.3, 0.6, 1], intensity: 3, range: 1.2 },
			{ position: [0, 0.9, 0.6], color: [0.5, 1, 0.5], intensity: 4, range: 1.1, direction: [0, -1, -0.4], innerConeAngle: 0.3, outerConeAngle: 0.9 },
			{ position: [0, 3, 2], color: [0.3, 0.3, 0.35], intensity: 1 },
		]);
		const sphereBuilder = new MeshBuilder();
		sphereBuilder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createIdentity(), "#e8e0d8", { hasOutline: false });
		const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
		const groundBuilder = new MeshBuilder();
		groundBuilder.addPart(createBoxGeometry(7, 0.1, 3), Matrix4.createTranslation(0, -0.55, 0), "#8890a0", { hasOutline: false });
		const groundMesh = renderer.createMesh(groundBuilder.readArrays());
		const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
		const bufferData = new Float32Array(32);
		bufferData.set(Matrix4.createTranslation(1.6, 0, 0).getElements(), 0);
		bufferData.set(Matrix4.createTranslation(2.4, 0, 0).getElements(), 16);
		const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, bufferData);
		// 왼쪽 구를 정점 조각으로 오른쪽 점광 옆에 옮긴다. (모형의 경계 구는 왼쪽이라 경계로 거르면 오른쪽 빛을 잃는다)
		const shiftMaterial = new ToonMaterial({ name: "pointCullShift", vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.x += 4.0; }" });
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 1.6, 4.5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.75, width / height, 0.1, 30);
		const readPixels = () => {
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return Array.from(pixels);
		};
		// 한 장면 그리기. (isCulled 를 모든 그리기에 건다, extra 는 그리기마다 더할 꼴)
		const drawScene = (pathName, options) => {
			webGL2RenderingContext.clearColor(0, 0, 0, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(groundMesh, Matrix4.createIdentity(), options);
			if (pathName === "mesh") {
				for (const x of [-2, 0, 2]) {
					renderer.drawMesh(sphereMesh, Matrix4.createTranslation(x, 0, 0), options);
				}
			}
			else if (pathName === "instanced") {
				renderer.drawMeshInstanced(sphereMesh, [{ modelMatrix: Matrix4.createTranslation(-2.4, 0, 0) }, { modelMatrix: Matrix4.createTranslation(-1.6, 0, 0) }], options);
			}
			else if (pathName === "buffer") {
				renderer.drawMeshInstanceBuffer(sphereMesh, instanceBuffer, 2, options);
			}
			else {
				renderer.drawMesh(sphereMesh, Matrix4.createTranslation(-2, 0, 0), Object.assign({ material: shiftMaterial }, options));
			}
			renderer.endFrame();
			const statistics = renderer.getFrameStatistics();
			return { pixels: readPixels(), culledPointLightCount: statistics.culledPointLightCount, drawnObjectCount: statistics.drawnObjectCount };
		};
		const captures = {};
		for (const pathName of ["mesh", "instanced", "buffer", "vertexChunk"]) {
			captures[pathName] = drawScene(pathName, {});
			captures[pathName + "Reference"] = drawScene(pathName, { isCulled: false });
		}
		// 셰이더가 비트대로 건너뛰는지: 왼쪽 구에 닿는 점광 0 의 비트를 억지로 켠다. (onBeforeDraw 가 렌더러 뒤에 쓴다)
		const forceOptions = {
			onBeforeDraw: (program, gl, kind) => {
				if (kind === "solid") {
					gl.uniform1i(program.getUniformLocation("pointLightCulledMask"), 1);
				}
			},
		};
		captures.forced = drawScene("mesh", forceOptions);
		return { captures: captures, glError: webGL2RenderingContext.getError() };
	}, width, height);
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

const compare = (first, second) => {
	let differentCount = 0;
	let largestDifference = 0;
	for (let index = 0; index < first.length; index++) {
		const difference = System.Math.abs(first[index] - second[index]);
		if (difference > 0) {
			differentCount++;
			largestDifference = System.Math.max(largestDifference, difference);
		}
	}
	return { differentCount, largestDifference };
};
const captures = result.captures;
// 그리기 길마다 거를 수. (바닥은 모든 빛이 닿아 0)
// - mesh: 왼쪽 구는 1, 2 를, 가운데 구는 0, 1 을, 오른쪽 구는 0, 2 를 거른다. (반지름 없는 3 은 늘 돈다)
// - instanced: 왼쪽 두 인스턴스 모두에 닿지 않는 1, 2. buffer: 오른쪽 두 인스턴스 모두에 닿지 않는 0, 2.
// - vertexChunk: 정점 조각이 자리를 옮기니 거르지 않는다.
const expectedTable = { mesh: 6, instanced: 2, buffer: 2, vertexChunk: 0 };
for (const pathName of ["mesh", "instanced", "buffer", "vertexChunk"]) {
	const culled = captures[pathName];
	const reference = captures[pathName + "Reference"];
	const change = compare(culled.pixels, reference.pixels);
	console.log("  " + pathName + ": 거른 점광 " + culled.culledPointLightCount + " (끈 판 " + reference.culledPointLightCount + "), 끈 판과 다른 성분 " + change.differentCount);
	check(culled.culledPointLightCount === expectedTable[pathName], pathName + " 거른 점광 수 " + expectedTable[pathName] + " (" + culled.culledPointLightCount + ")");
	check(reference.culledPointLightCount === 0, pathName + " isCulled: false 면 거르지 않음 (" + reference.culledPointLightCount + ")");
	check(change.differentCount === 0, pathName + " 화면이 모든 빛을 돈 판과 바이트까지 같음 (" + change.differentCount + ", 가장 큰 차 " + change.largestDifference + ")");
}
const background = compare(captures.mesh.pixels, new Array(captures.mesh.pixels.length).fill(0));
check(background.differentCount > 10000, "장면이 그려짐 (" + background.differentCount + ")");
const forcedChange = compare(captures.forced.pixels, captures.mesh.pixels);
console.log("  닿는 빛의 비트를 억지로 켜면 다른 성분 " + forcedChange.differentCount);
check(forcedChange.differentCount > 100, "셰이더가 비트가 켜진 빛을 건너뜀 (" + forcedChange.differentCount + ")");
check(result.glError === 0, "GL 오류 없음 (" + result.glError + ")");
console.log("툰 물체별 빛 목록 크롬 시험 통과 (" + checkCount + " 검사)");

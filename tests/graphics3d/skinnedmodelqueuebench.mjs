//==============================================================================
// 스킨 모형 50 개를 그리는 CPU 시간 재기. (NODE_PATH=$(npm root -g) node tests/graphics3d/skinnedmodelqueuebench.mjs [모형 수])
// - 헤드리스 크롬(창을 띄우지 않는다)에서 마네킹(mannequin_female.glb, 관절 65, 드로어블 둘)의 인스턴스를 저마다 다른 자세로 세우고 같은 화면을 두 길로 그린다.
//   전용 셰이더: "vanilla/lit" 을 준 SkinnedModelRenderer.draw 를 모형마다(유니폼을 걸어 그리는 길). 옛 길: SkinnedModelRenderer.draw 를 모형마다(옛 겉모습을 공통 길로). 새 길: DrawQueue3D.addSkinnedModel 로 담아 한 번에. 그림자는 옛 길이 drawDepth, 새 길이 drawShadows 다. 바로 그리기(drawSkinnedModel)와 선의 판(ScreenOutline)을 켠 줄도 같이 잰다.
// - 재는 것은 GL 부름까지의 CPU 시간(performance.now)이다. 그 뒤 화소 하나를 읽어 GPU 까지 끝난 시간도 따로 찍는다. 앞의 60 프레임은 버리고 다음 240 프레임의 평균과 가운데 값을 찍는다.
// - 프레임마다 모든 모형의 자세를 새로 셈한다. (자세가 바뀌는 캐릭터의 값) 자세 셈 시간과, 자세를 셈하지 않고 다시 그리기만 한 시간도 찍는다.
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const modelCount = process.argv.length > 2 ? Number(process.argv[2]) : 50;
const contentTypeTable = { ".js": "text/javascript", ".glb": "model/gltf-binary" };
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>skinnedmodelqueuebench</title><body><canvas id=\"canvas\" width=\"1280\" height=\"720\"></canvas></body>");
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
const chromePathList = [...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"];
const browser = await launchBrowser(puppeteer, { executablePath: chromePathList.find((chromePath) => fs.existsSync(chromePath)), headless: true, args: ["--mute-audio"] });
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => console.error(error));
	await gotoPage(page, "http://127.0.0.1:" + server.address().port + "/");
	const result = await page.evaluate(async (count) => {
		const { ShaderLibrary, SkinnedModel, SkinnedModelRenderer, ToonRenderer, DrawQueue3D, ScreenOutline, ShadowMap, Matrix4, Vector3 } = await import("/import.js");
		const gl = document.getElementById("canvas").getContext("webgl2", { antialias: false });
		const skinnedRenderer = new SkinnedModelRenderer(gl);
		const uniformRenderer = new SkinnedModelRenderer(gl, null, null, ShaderLibrary.find("vanilla/lit"));
		const renderer = new ToonRenderer(gl);
		const sourceModel = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/mannequin_female.glb", skinnedRenderer);
		const modelList = [sourceModel];
		while (modelList.length < count) {
			modelList.push(sourceModel.createInstance());
		}
		const clipNameList = sourceModel.getAnimationNameList();
		const matrixList = modelList.map((model, index) => {
			model.playAnimation(clipNameList[index % clipNameList.length], 0);
			model.update(index * 0.07);
			return Matrix4.createTranslation(index % 10 - 4.5, 0, Math.floor(index / 10) * -1.25);
		});
		const elementsList = matrixList.map((matrix) => matrix.getElements());
		const eye = [0, 3, 7];
		const viewMatrix = Matrix4.createLookAt(Vector3.create(...eye), Vector3.create(0, 0.75, -2), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.9, 1280 / 720, 0.1, 100);
		const viewProjectionMatrix = projectionMatrix.clone();
		viewProjectionMatrix.multiply(viewMatrix);
		const viewProjectionElements = viewProjectionMatrix.getElements();
		const shadowMap = new ShadowMap(gl, 1024);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, -2), Vector3.create(-0.4, -1, -0.3), 8, 0.5, 40);
		renderer.setLight([-0.4, -1, -0.3], [1, 1, 1], [0.4, 0.4, 0.4], [0.2, 0.2, 0.2]);
		const queue = new DrawQueue3D();
		const lineQueue = new DrawQueue3D();
		lineQueue.setScreenOutline(new ScreenOutline(gl));
		const pixel = new Uint8Array(4);
		const clear = () => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, 1280, 720);
			gl.enable(gl.DEPTH_TEST);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		};
		const drawOld = (oldRenderer) => {
			for (let index = 0; index < count; ++index) {
				oldRenderer.draw(modelList[index], viewProjectionElements, elementsList[index], ...eye);
			}
		};
		const drawOldShadow = (oldRenderer) => {
			shadowMap.beginRender();
			const lightElements = shadowMap.getLightViewProjectionMatrix().getElements();
			for (let index = 0; index < count; ++index) {
				oldRenderer.drawDepth(modelList[index], lightElements, elementsList[index]);
			}
		};
		const fillQueue = () => {
			queue.clear();
			for (let index = 0; index < count; ++index) {
				queue.addSkinnedModel(modelList[index], matrixList[index]);
			}
		};
		const wayList = [
			["전용 셰이더 몸", () => drawOld(uniformRenderer), false],
			["옛 길 몸", () => drawOld(skinnedRenderer), false],
			["새 길 몸 (줄)", () => {
				fillQueue();
				queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			}, false],
			["새 길 몸 (바로 그리기)", () => {
				renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
				for (let index = 0; index < count; ++index) {
					renderer.drawSkinnedModel(modelList[index], matrixList[index]);
				}
				renderer.endFrame();
			}, false],
			["전용 셰이더 그림자와 몸", () => {
				drawOldShadow(uniformRenderer);
				clear();
				drawOld(uniformRenderer);
			}, true],
			["옛 길 그림자와 몸", () => {
				drawOldShadow(skinnedRenderer);
				clear();
				drawOld(skinnedRenderer);
			}, true],
			["새 길 그림자와 몸 (줄)", () => {
				fillQueue();
				queue.drawShadows(renderer, shadowMap);
				queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			}, true],
			["새 길 몸과 선의 판 (줄)", () => {
				lineQueue.clear();
				for (let index = 0; index < count; ++index) {
					lineQueue.addSkinnedModel(modelList[index], matrixList[index]);
				}
				lineQueue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
			}, false],
		];
		const summarize = (list) => {
			const sorted = list.slice().sort((left, right) => left - right);
			return { average: list.reduce((sum, value) => sum + value, 0) / list.length, median: sorted[Math.floor(sorted.length / 2)] };
		};
		const output = { counts: null, wayList: [] };
		// 길을 번갈아 재지 않고 길마다 몰아 잰 뒤 한 번 더 되풀이해 나중 것을 쓴다. (JIT 이 자리 잡은 뒤)
		for (const isUpdating of [true, false]) {
			for (let repeat = 0; repeat < 2; ++repeat) {
				for (const [name, draw, hasShadow] of wayList) {
					renderer.setShadow(hasShadow ? shadowMap : null, 0.8);
					skinnedRenderer.setShadow(hasShadow ? shadowMap : null, 0.8);
					uniformRenderer.setShadow(hasShadow ? shadowMap : null, 0.8);
					const drawTimeList = [];
					const totalTimeList = [];
					const updateTimeList = [];
					for (let frameIndex = 0; frameIndex < 300; ++frameIndex) {
						const updateStart = performance.now();
						if (isUpdating) {
							for (const model of modelList) {
								model.update(1 / 60);
							}
						}
						clear();
						const drawStart = performance.now();
						draw();
						const drawEnd = performance.now();
						gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
						const finishEnd = performance.now();
						if (frameIndex >= 60) {
							drawTimeList.push(drawEnd - drawStart);
							totalTimeList.push(finishEnd - drawStart);
							updateTimeList.push(drawStart - updateStart);
						}
						if (frameIndex % 30 === 0) {
							await new Promise((resolve) => setTimeout(resolve, 0));
						}
					}
					if (repeat === 1) {
						output.wayList.push({ name: name + (isUpdating ? "" : ", 자세 그대로"), draw: summarize(drawTimeList), total: summarize(totalTimeList), update: summarize(updateTimeList), statistics: Object.assign({}, renderer.getFrameStatistics()) });
					}
				}
			}
		}
		output.glError = gl.getError();
		return output;
	}, modelCount);
	for (const way of result.wayList) {
		console.log(`${way.name}: 그리기 평균 ${way.draw.average.toFixed(3)} ms, 가운데 ${way.draw.median.toFixed(2)} ms, GPU 까지 평균 ${way.total.average.toFixed(3)} ms, 자세 셈 평균 ${way.update.average.toFixed(3)} ms, 그리기 부름 ${way.statistics.drawCallCount}`);
	}
	console.log("GL 오류 " + result.glError);
}
finally {
	await browser.close();
	server.close();
}

//==============================================================================
// 툰 후처리 뒤 그리기 자리의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonafterpostprocesschrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 상자를 ToonPostProcess(노출 1.6, 블룸)로 그리고, addAfterPostProcessPass 로 색 사각형 둘을 그린다.
//   뒤 사각형은 NDC 깊이 0.999(상자 뒤, 바탕 앞), 앞 사각형은 -0.5 다. 색은 k / 255 라 톤매핑을 거치지 않으면 바이트가 정확히 k 다.
// - 넣지 않은 프레임과 빈 콜백을 넣은 프레임은 해상도 배율 1 에서 화소가 같다. (깊이 렌더버퍼, 멀티샘플 푼 깊이, 깊이 텍스처와 FXAA)
// - 깊이 시험을 켜면 뒤 사각형은 상자에 가리고 바탕 위에는 보인다. 끄면 상자 위에도 보인다. 같은 색을 씬에 그리면 톤매핑으로 바이트가 달라진다.
// - FXAA, 멀티샘플(4), 해상도 배율 0.5, 출력 사각형, ToonView3D 렌더 스케일 0.5 와 함께 맞다. GL 오류가 없다.
// - 그리기 줄: 꼴 isDrawnAfterPostProcess 로 보낸 공은 장면에서 빠지고(블룸, 깊이에 닿지 않음), 후처리 없이 화면 색으로 바로 그린 것과 화소가 같다.
//   단계 afterPostProcess 에서 깊이를 비우면 상자 뒤의 공도 위에 보인다. 후처리를 맡기지 않으면 같은 프레임 끝에 그린다.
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
const repositoryPath = process.env.TOON_AFTER_POST_PROCESS_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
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
		response.end("<!doctype html><title>after</title><body style=\"margin:0\"><canvas id=\"canvas\" width=\"320\" height=\"200\"></canvas></body>");
		return;
	}
	if (requestPath === "/view") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>view</title><body style=\"margin:0\"><canvas id=\"gameCanvas\"></canvas></body>");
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
let captures = null;
let viewCaptures = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	captures = await page.evaluate(async () => {
		const { ToonRenderer, ToonPostProcess, ToonDrawQueue, ToonDrawStage, MeshBuilder, createBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const width = 320;
		const height = 200;
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const gl = webGL2RenderingContext;
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const boxBuilder = new MeshBuilder();
		boxBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#f0c080", { hasOutline: false, glow: 1.5 });
		const boxMesh = renderer.createMesh(boxBuilder.readArrays());
		const ballBuilder = new MeshBuilder();
		ballBuilder.addPart(createSphereGeometry(0.18, 24, 16), Matrix4.createIdentity(), "#40d0ff", { hasOutline: false });
		const ballMesh = renderer.createMesh(ballBuilder.readArrays());
		const camera = new Camera3D();
		camera.setPerspective(0.8, 0.1, 50);
		camera.setAspectRatio(width / height);
		camera.lookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));

		// 색 사각형 프로그램. (클립 좌표의 사각형, NDC 깊이, 단색)
		const compileShader = (type, source) => {
			const shader = gl.createShader(type);
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			return shader;
		};
		const program = gl.createProgram();
		gl.attachShader(program, compileShader(gl.VERTEX_SHADER, "#version 300 es\nuniform vec4 rect;\nuniform float depth;\nvoid main() {\n\tvec2 corners[6] = vec2[6](vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(1.0, 1.0), vec2(0.0, 0.0), vec2(1.0, 1.0), vec2(0.0, 1.0));\n\tgl_Position = vec4(mix(rect.xy, rect.zw, corners[gl_VertexID]), depth, 1.0);\n}\n"));
		gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, "#version 300 es\nprecision highp float;\nuniform vec4 color;\nout vec4 fragmentColor;\nvoid main() {\n\tfragmentColor = color;\n}\n"));
		gl.linkProgram(program);
		const vertexArray = gl.createVertexArray();
		const backRect = [-0.8, -0.1, 0.8, 0.1];
		const backColor = [204, 64, 128];
		const frontRect = [0.5, 0.5, 0.9, 0.9];
		const frontColor = [26, 230, 77];
		const drawRect = (rect, depth, color) => {
			gl.useProgram(program);
			gl.bindVertexArray(vertexArray);
			gl.uniform4f(gl.getUniformLocation(program, "rect"), rect[0], rect[1], rect[2], rect[3]);
			gl.uniform1f(gl.getUniformLocation(program, "depth"), depth);
			gl.uniform4f(gl.getUniformLocation(program, "color"), color[0] / 255, color[1] / 255, color[2] / 255, 1);
			gl.drawArrays(gl.TRIANGLES, 0, 6);
			gl.bindVertexArray(null);
		};
		const passStates = [];
		const errorList = [];
		const System = globalThis;
		const drawRects = (isDepthTested) => {
			return (passContext, output) => {
				const boundFramebuffer = passContext.getParameter(passContext.FRAMEBUFFER_BINDING);
				const viewport = passContext.getParameter(passContext.VIEWPORT);
				passStates.push({ isSameFramebuffer: boundFramebuffer === output.outputFramebuffer, viewport: Array.from(viewport), outputViewport: output.outputViewport.slice(), isDepthTestEnabled: passContext.isEnabled(passContext.DEPTH_TEST), isBlendEnabled: passContext.isEnabled(passContext.BLEND) });
				if (isDepthTested) {
					passContext.enable(passContext.DEPTH_TEST);
					passContext.depthFunc(passContext.LEQUAL);
				}
				drawRect(backRect, 0.999, backColor);
				drawRect(frontRect, -0.5, frontColor);
				passContext.disable(passContext.DEPTH_TEST);
			};
		};
		const readPixels = () => {
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return Array.from(pixels);
		};
		const clearCanvas = () => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(1, 0, 1, 1);
			gl.clear(gl.COLOR_BUFFER_BIT);
		};
		// mode: "none" 넣지 않음, "empty" 빈 콜백, "rects" 깊이 시험 켜고 사각형, "rectsOnTop" 깊이 시험 끄고, "sceneRect" 같은 색을 씬에.
		const readFrame = (postProcess, mode, viewport) => {
			clearCanvas();
			renderer.setHdrOutput(postProcess.getUseFloatColor());
			postProcess.begin([0.05, 0.06, 0.08]);
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(boxMesh, Matrix4.createRotationY(0.0));
			renderer.endFrame();
			if (mode === "sceneRect") {
				gl.disable(gl.DEPTH_TEST);
				drawRect(frontRect, -0.5, frontColor);
			}
			if (mode === "empty") {
				postProcess.addAfterPostProcessPass(() => {
				});
			}
			else if (mode === "rects") {
				postProcess.addAfterPostProcessPass(drawRects(true));
			}
			else if (mode === "rectsOnTop") {
				postProcess.addAfterPostProcessPass(drawRects(false));
			}
			const passCountBeforeEnd = postProcess.getAfterPostProcessPassCount();
			postProcess.end(null, viewport);
			const passCountAfterEnd = postProcess.getAfterPostProcessPassCount();
			const error = gl.getError();
			if (error !== 0) {
				errorList.push(mode + " " + System.JSON.stringify(viewport) + " " + error);
			}
			return { pixels: readPixels(), passCountBeforeEnd: passCountBeforeEnd, passCountAfterEnd: passCountAfterEnd };
		};
		const full = [0, 0, width, height];
		const result = { width: width, height: height, configurations: {} };
		const configurationList = [
			{ name: "renderbuffer", options: { sampleCount: 0 }, fxaa: false, resolutionScale: 1 },
			{ name: "multisample", options: { sampleCount: 4 }, fxaa: false, resolutionScale: 1 },
			{ name: "depthTextureFxaa", options: { sampleCount: 4, useDepthTexture: true, depthBits: 24 }, fxaa: true, resolutionScale: 1 },
			{ name: "halfScale", options: { sampleCount: 0 }, fxaa: false, resolutionScale: 0.5 },
			{ name: "halfScaleFxaaMultisample", options: { sampleCount: 4 }, fxaa: true, resolutionScale: 0.5 },
		];
		for (const configuration of configurationList) {
			errorList.push("configuration " + configuration.name);
			const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height, configuration.options);
			postProcess.setExposure(1.6);
			postProcess.setBloom(true, 0.6, 0.9, 1.6);
			postProcess.setResolutionScale(configuration.resolutionScale);
			postProcess.setFxaa(configuration.fxaa);
			const none = readFrame(postProcess, "none", full);
			const empty = readFrame(postProcess, "empty", full);
			const rects = readFrame(postProcess, "rects", full);
			const rectsOnTop = readFrame(postProcess, "rectsOnTop", full);
			const noneAgain = readFrame(postProcess, "none", full);
			const sceneRect = readFrame(postProcess, "sceneRect", full);
			result.configurations[configuration.name] = {
				sampleCount: postProcess.getSampleCount(),
				none: none.pixels,
				empty: empty.pixels,
				rects: rects.pixels,
				rectsOnTop: rectsOnTop.pixels,
				noneAgain: noneAgain.pixels,
				sceneRect: sceneRect.pixels,
				passCounts: [rects.passCountBeforeEnd, rects.passCountAfterEnd, none.passCountBeforeEnd],
				sceneSize: [postProcess.getSceneRenderTarget().getWidth(), postProcess.getSceneRenderTarget().getHeight()],
			};
			// 지우는 패스의 프로그램이 묶인 채면 렌더러가 다음 프레임에 지운 프로그램을 되돌려 묶는다. (시험이 같은 컨텍스트에서 후처리를 바꿔 쓰므로 풀고 지운다)
			gl.useProgram(null);
			postProcess.destroy();
		}
		result.passStates = passStates;

		// 출력 사각형. (160 x 100 을 [80, 50] 에)
		const smallPostProcess = new ToonPostProcess(webGL2RenderingContext, 160, 100, { sampleCount: 4 });
		smallPostProcess.setExposure(1.6);
		smallPostProcess.setFxaa(true);
		result.viewport = readFrame(smallPostProcess, "rects", [80, 50, 160, 100]).pixels;
		// 지우는 패스의 프로그램이 묶인 채면 렌더러가 다음 프레임에 지운 프로그램을 되돌려 묶는다. (시험이 같은 컨텍스트에서 후처리를 바꿔 쓰므로 풀고 지운다)
		gl.useProgram(null);
		smallPostProcess.destroy();

		// 그리기 줄. (상자는 장면, 공은 후처리 뒤 자리)
		const queuePostProcess = new ToonPostProcess(webGL2RenderingContext, width, height, { sampleCount: 0 });
		queuePostProcess.setExposure(1.6);
		queuePostProcess.setBloom(true, 0.6, 0.9, 1.6);
		const ballFrontMatrix = Matrix4.createTranslation(0.25, 0.15, 0.7);
		const ballBehindMatrix = Matrix4.createTranslation(0, 0, -0.9);
		const queue = new ToonDrawQueue();
		queue.setPostProcess(queuePostProcess);
		const readQueueFrame = (ballMatrix, ballOptions, isDepthCleared) => {
			clearCanvas();
			renderer.setHdrOutput(true);
			queuePostProcess.begin([0.05, 0.06, 0.08]);
			queue.clear();
			queue.addMesh(boxMesh, Matrix4.createIdentity());
			if (ballMatrix !== null) {
				queue.addMesh(ballMesh, ballMatrix, ballOptions);
			}
			if (isDepthCleared) {
				queue.addPass(ToonDrawStage.afterPostProcess, (passRenderer, passContext) => {
					passContext.clear(passContext.DEPTH_BUFFER_BIT);
				});
			}
			queue.draw(renderer, camera);
			const afterPassCount = queuePostProcess.getAfterPostProcessPassCount();
			queuePostProcess.end(null, full);
			return { pixels: readPixels(), afterPassCount: afterPassCount, isHdrOutput: renderer.isHdrOutput() };
		};
		const readReference = (ballMatrix) => {
			clearCanvas();
			renderer.setHdrOutput(false);
			gl.clear(gl.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(ballMesh, ballMatrix);
			renderer.endFrame();
			renderer.setHdrOutput(true);
			return readPixels();
		};
		const afterOptions = { isDrawnAfterPostProcess: true };
		const boxOnly = readQueueFrame(null, null, false);
		const ballFront = readQueueFrame(ballFrontMatrix, afterOptions, false);
		const ballBehind = readQueueFrame(ballBehindMatrix, afterOptions, false);
		const ballBehindOnTop = readQueueFrame(ballBehindMatrix, afterOptions, true);
		result.queue = {
			boxOnly: boxOnly.pixels,
			ballFront: ballFront.pixels,
			ballBehind: ballBehind.pixels,
			ballBehindOnTop: ballBehindOnTop.pixels,
			afterPassCounts: [boxOnly.afterPassCount, ballFront.afterPassCount, ballBehindOnTop.afterPassCount],
			isHdrOutputRestored: ballFront.isHdrOutput,
			referenceFront: readReference(ballFrontMatrix),
			referenceBehind: readReference(ballBehindMatrix),
		};
		// 후처리를 맡기지 않은 줄은 같은 프레임 끝에 그린다. (보낸 것과 보내지 않은 것이 같은 화면)
		const plainQueue = new ToonDrawQueue();
		const readPlainFrame = (ballOptions) => {
			clearCanvas();
			renderer.setHdrOutput(false);
			gl.clear(gl.DEPTH_BUFFER_BIT);
			plainQueue.clear();
			plainQueue.addMesh(boxMesh, Matrix4.createIdentity());
			plainQueue.addMesh(ballMesh, ballFrontMatrix, ballOptions);
			plainQueue.draw(renderer, camera);
			renderer.setHdrOutput(true);
			return readPixels();
		};
		result.queue.plainNormal = readPlainFrame({});
		result.queue.plainAfter = readPlainFrame(afterOptions);
		// 지우는 패스의 프로그램이 묶인 채면 렌더러가 다음 프레임에 지운 프로그램을 되돌려 묶는다. (시험이 같은 컨텍스트에서 후처리를 바꿔 쓰므로 풀고 지운다)
		gl.useProgram(null);
		queuePostProcess.destroy();
		result.error = gl.getError();
		result.errorList = errorList;
		return result;
	});
	await page.close();

	// ToonView3D 렌더 스케일. (엔진을 돌려 노드 사각형 안에 후처리와 후처리 뒤 사각형을 그린다)
	const captureView = async (renderScale) => {
		const viewPage = await browser.newPage();
		await viewPage.setViewport({ width: 400, height: 300, deviceScaleFactor: 1 });
		await gotoPage(viewPage, "http://127.0.0.1:" + port + "/view");
		const captured = await viewPage.evaluate(async (renderScale) => {
			const { Engine, EngineConfiguration, Scene, WorldNode, Vector2, Vector3, Matrix4, Pivot, ToonView3D, ToonPostProcess, MeshBuilder, createBoxGeometry } = await import("/import.js");
			return await new Promise((resolve) => {
				let frame = 0;
				class MainScene extends Scene {
					initialize(engine) {
						super.initialize(engine);
						const node = new WorldNode();
						this.getRoot().addChild(node);
						node.setPivot(Pivot.topLeft);
						node.setLocalPosition(Vector2.create(0, 0));
						node.setContentSizeXY(400, 300);
						const view = node.addComponent(ToonView3D);
						view.setRenderScale(renderScale);
						view.getCamera().setPerspective(0.8, 0.1, 50);
						view.getCamera().lookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
						const builder = new MeshBuilder();
						builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#f0c080", { hasOutline: false });
						const arrays = builder.readArrays();
						let mesh = null;
						let postProcess = null;
						let program = null;
						let vertexArray = null;
						view.setDrawCallback((renderer, camera, screenRect, gl, output) => {
							if (mesh === null) {
								mesh = renderer.createMesh(arrays);
								postProcess = new ToonPostProcess(gl, screenRect.size.x, screenRect.size.y, { sampleCount: 4 });
								postProcess.setFxaa(true);
								const compileShader = (type, source) => {
									const shader = gl.createShader(type);
									gl.shaderSource(shader, source);
									gl.compileShader(shader);
									return shader;
								};
								program = gl.createProgram();
								gl.attachShader(program, compileShader(gl.VERTEX_SHADER, "#version 300 es\nvoid main() {\n\tvec2 corners[6] = vec2[6](vec2(0.5, 0.5), vec2(0.9, 0.5), vec2(0.9, 0.9), vec2(0.5, 0.5), vec2(0.9, 0.9), vec2(0.5, 0.9));\n\tgl_Position = vec4(corners[gl_VertexID], -0.5, 1.0);\n}\n"));
								gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, "#version 300 es\nprecision highp float;\nout vec4 fragmentColor;\nvoid main() {\n\tfragmentColor = vec4(26.0 / 255.0, 230.0 / 255.0, 77.0 / 255.0, 1.0);\n}\n"));
								gl.linkProgram(program);
								vertexArray = gl.createVertexArray();
							}
							renderer.setHdrOutput(postProcess.getUseFloatColor());
							renderer.clearScreenRect();
							postProcess.resize(screenRect.size.x, screenRect.size.y);
							postProcess.begin([0.05, 0.06, 0.08]);
							renderer.beginFrameWithCamera(camera);
							renderer.drawMesh(mesh, Matrix4.createIdentity());
							renderer.endFrame();
							postProcess.addAfterPostProcessPass((passContext) => {
								passContext.useProgram(program);
								passContext.bindVertexArray(vertexArray);
								passContext.drawArrays(passContext.TRIANGLES, 0, 6);
								passContext.bindVertexArray(null);
							});
							postProcess.end(output.outputFramebuffer, output.outputViewport);
						});
					}
					draw(graphic) {
						super.draw(graphic);
						frame++;
						if (frame === 12) {
							const gl = graphic.getWebGL2RenderingContext();
							graphic.flushBatch();
							const width = gl.drawingBufferWidth;
							const height = gl.drawingBufferHeight;
							const pixels = new Uint8Array(width * height * 4);
							gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
							resolve({ width, height, pixels: Array.from(pixels), error: gl.getError() });
						}
					}
				}
				const engineConfiguration = new EngineConfiguration();
				engineConfiguration.canvasId = "gameCanvas";
				engineConfiguration.referenceResolutionSize = Vector2.create(400, 300);
				engineConfiguration.defaultFontUrl = "";
				engineConfiguration.useDevTools = false;
				engineConfiguration.antialias = false;
				const engine = new Engine(engineConfiguration);
				engine.run(new MainScene());
			});
		}, renderScale);
		await viewPage.close();
		return captured;
	};
	viewCaptures = { full: await captureView(1), half: await captureView(0.5) };
}
finally {
	await browser.close();
	server.close();
}

check(captures.error === 0 && captures.errorList.every((line) => line.startsWith("configuration ")), "GL 오류 없음 (" + captures.error + ", " + captures.errorList.join(" / ") + ")");
const width = captures.width;
const height = captures.height;
const countDifferent = (first, second) => {
	let count = 0;
	for (let index = 0; index < first.length; index += 4) {
		if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2]) {
			count++;
		}
	}
	return count;
};
// NDC 자리의 화소. (GL 은 아래 줄부터)
const readNdcPixel = (pixels, ndcX, ndcY, viewport = [0, 0, width, height]) => {
	const pixelX = System.Math.floor(viewport[0] + (ndcX * 0.5 + 0.5) * viewport[2]);
	const pixelY = System.Math.floor(viewport[1] + (ndcY * 0.5 + 0.5) * viewport[3]);
	const index = (pixelY * width + pixelX) * 4;
	return [pixels[index], pixels[index + 1], pixels[index + 2]];
};
const isSameColor = (first, second) => {
	return first[0] === second[0] && first[1] === second[1] && first[2] === second[2];
};
const backColor = [204, 64, 128];
const frontColor = [26, 230, 77];
const backOutsideBox = [-0.6, 0];
const boxCenter = [0, 0];
const frontCenter = [0.7, 0.7];
// 사각형 안이거나 가장자리에서 두 화소 안쪽인지. (FXAA, 배율이 가장자리를 섞는 곳)
const isNearRect = (pixelX, pixelY, rect) => {
	const left = (rect[0] * 0.5 + 0.5) * width - 2;
	const right = (rect[2] * 0.5 + 0.5) * width + 2;
	const bottom = (rect[1] * 0.5 + 0.5) * height - 2;
	const top = (rect[3] * 0.5 + 0.5) * height + 2;
	return pixelX >= left && pixelX <= right && pixelY >= bottom && pixelY <= top;
};
for (const [name, capture] of System.Object.entries(captures.configurations)) {
	const isFullScale = !name.startsWith("halfScale");
	console.log("  " + name + ": 표본 " + capture.sampleCount + ", 씬 판 " + capture.sceneSize.join("x"));
	check(capture.passCounts[0] === 1 && capture.passCounts[1] === 0 && capture.passCounts[2] === 0, name + ": end 가 넣은 콜백을 부르고 비움 (" + capture.passCounts.join(", ") + ")");
	check(countDifferent(capture.none, capture.noneAgain) === 0, name + ": 넣은 프레임 뒤 넣지 않은 프레임은 처음과 같음");
	if (isFullScale) {
		check(countDifferent(capture.none, capture.empty) === 0, name + ": 배율 1 에서 빈 콜백을 넣어도 화소가 같음 (" + countDifferent(capture.none, capture.empty) + ")");
	}
	check(isSameColor(readNdcPixel(capture.rects, backOutsideBox[0], backOutsideBox[1]), backColor), name + ": 바탕 위 뒤 사각형은 톤매핑 없는 색 " + readNdcPixel(capture.rects, backOutsideBox[0], backOutsideBox[1]));
	check(isSameColor(readNdcPixel(capture.rects, frontCenter[0], frontCenter[1]), frontColor), name + ": 앞 사각형은 톤매핑 없는 색 " + readNdcPixel(capture.rects, frontCenter[0], frontCenter[1]));
	check(isSameColor(readNdcPixel(capture.rects, boxCenter[0], boxCenter[1]), readNdcPixel(capture.none, boxCenter[0], boxCenter[1])), name + ": 깊이 시험을 켜면 뒤 사각형은 상자에 가림");
	check(isSameColor(readNdcPixel(capture.rectsOnTop, boxCenter[0], boxCenter[1]), backColor), name + ": 깊이 시험을 끄면 상자 위에도 보임");
	check(!isSameColor(readNdcPixel(capture.sceneRect, frontCenter[0], frontCenter[1]), frontColor), name + ": 같은 색을 씬에 그리면 톤매핑으로 바이트가 다름 " + readNdcPixel(capture.sceneRect, frontCenter[0], frontCenter[1]));
	if (isFullScale && name !== "depthTextureFxaa") {
		// FXAA 없이 배율 1 이면 사각형 밖 화소는 넣지 않은 프레임과 같다.
		let outsideChanged = 0;
		for (let pixelY = 0; pixelY < height; pixelY++) {
			for (let pixelX = 0; pixelX < width; pixelX++) {
				if (isNearRect(pixelX, pixelY, [-0.8, -0.1, 0.8, 0.1]) || isNearRect(pixelX, pixelY, [0.5, 0.5, 0.9, 0.9])) {
					continue;
				}
				const index = (pixelY * width + pixelX) * 4;
				if (capture.none[index] !== capture.rects[index] || capture.none[index + 1] !== capture.rects[index + 1] || capture.none[index + 2] !== capture.rects[index + 2]) {
					outsideChanged++;
				}
			}
		}
		check(outsideChanged === 0, name + ": 사각형 밖은 그대로 (" + outsideChanged + ")");
	}
}
check(captures.configurations.multisample.sampleCount >= 2 && captures.configurations.depthTextureFxaa.sampleCount >= 2, "멀티샘플 판으로 지음");
check(captures.configurations.halfScale.sceneSize[0] === 160 && captures.configurations.halfScale.sceneSize[1] === 100, "배율 0.5 의 씬 판 160x100");
const firstPassState = captures.passStates[0];
check(firstPassState.isSameFramebuffer && firstPassState.viewport.join(",") === "0,0,320,200" && firstPassState.outputViewport.join(",") === "0,0,320,200", "콜백에 묶인 프레임버퍼와 뷰포트가 output 과 같음");
check(!firstPassState.isDepthTestEnabled && !firstPassState.isBlendEnabled, "깊이 시험과 섞기는 꺼진 채로 부름");
const halfPassState = captures.passStates.find((passState) => passState.viewport[2] === 160 && passState.viewport[3] === 100);
check(halfPassState !== undefined && halfPassState.outputViewport.join(",") === "0,0,160,100", "배율 0.5 의 콜백 뷰포트는 씬 판 크기");

// 출력 사각형.
let outsideTouched = 0;
for (let pixelY = 0; pixelY < height; pixelY++) {
	for (let pixelX = 0; pixelX < width; pixelX++) {
		const index = (pixelY * width + pixelX) * 4;
		const isMagenta = captures.viewport[index] === 255 && captures.viewport[index + 1] === 0 && captures.viewport[index + 2] === 255;
		const isInside = pixelX >= 80 && pixelX < 240 && pixelY >= 50 && pixelY < 150;
		if (!isInside && !isMagenta) {
			outsideTouched++;
		}
	}
}
check(outsideTouched === 0, "출력 사각형 밖은 그대로 (" + outsideTouched + ")");
check(isSameColor(readNdcPixel(captures.viewport, frontCenter[0], frontCenter[1], [80, 50, 160, 100]), frontColor), "출력 사각형 안의 앞 사각형 색");

// 그리기 줄.
const queue = captures.queue;
check(queue.afterPassCounts[0] === 0 && queue.afterPassCounts[1] === 1 && queue.afterPassCounts[2] === 1, "보낸 것이나 단계 콜백이 있을 때만 후처리에 넣음 (" + queue.afterPassCounts.join(", ") + ")");
check(queue.isHdrOutputRestored === true, "후처리 뒤 그리기 뒤 렌더러 HDR 출력을 되돌림");
let ballPixelCount = 0;
let ballMismatch = 0;
let sceneChanged = 0;
const referenceBackground = [255, 0, 255];
for (let index = 0; index < queue.referenceFront.length; index += 4) {
	const isBall = !(queue.referenceFront[index] === referenceBackground[0] && queue.referenceFront[index + 1] === referenceBackground[1] && queue.referenceFront[index + 2] === referenceBackground[2]);
	if (isBall) {
		ballPixelCount++;
		if (queue.ballFront[index] !== queue.referenceFront[index] || queue.ballFront[index + 1] !== queue.referenceFront[index + 1] || queue.ballFront[index + 2] !== queue.referenceFront[index + 2]) {
			ballMismatch++;
		}
	}
	else if (queue.ballFront[index] !== queue.boxOnly[index] || queue.ballFront[index + 1] !== queue.boxOnly[index + 1] || queue.ballFront[index + 2] !== queue.boxOnly[index + 2]) {
		sceneChanged++;
	}
}
console.log("  그리기 줄: 공 화소 " + ballPixelCount + ", 다른 화소 " + ballMismatch + ", 공 밖에서 바뀐 화소 " + sceneChanged);
check(ballPixelCount > 300, "공을 그림 (" + ballPixelCount + ")");
check(ballMismatch === 0, "보낸 공은 후처리 없이 화면 색으로 그린 것과 화소가 같음 (" + ballMismatch + ")");
check(sceneChanged === 0, "보낸 공은 장면에서 빠짐 (블룸, 깊이에 닿지 않아 공 밖은 그대로, " + sceneChanged + ")");
check(countDifferent(queue.ballBehind, queue.boxOnly) === 0, "상자 뒤의 보낸 공은 씬 깊이에 가림");
let behindBallPixelCount = 0;
let behindMismatch = 0;
for (let index = 0; index < queue.referenceBehind.length; index += 4) {
	const isBall = !(queue.referenceBehind[index] === referenceBackground[0] && queue.referenceBehind[index + 1] === referenceBackground[1] && queue.referenceBehind[index + 2] === referenceBackground[2]);
	if (isBall) {
		behindBallPixelCount++;
		if (queue.ballBehindOnTop[index] !== queue.referenceBehind[index] || queue.ballBehindOnTop[index + 1] !== queue.referenceBehind[index + 1] || queue.ballBehindOnTop[index + 2] !== queue.referenceBehind[index + 2]) {
			behindMismatch++;
		}
	}
}
check(behindBallPixelCount > 100 && behindMismatch === 0, "단계 afterPostProcess 에서 깊이를 비우면 상자 뒤의 공도 위에 보임 (" + behindBallPixelCount + ", " + behindMismatch + ")");
check(countDifferent(queue.plainNormal, queue.plainAfter) === 0, "후처리를 맡기지 않으면 같은 프레임 끝에 그려 화면이 같음");

// ToonView3D 렌더 스케일.
for (const [name, capture] of System.Object.entries(viewCaptures)) {
	check(capture.error === 0, "ToonView3D " + name + ": GL 오류 없음 (" + capture.error + ")");
	const viewWidth = capture.width;
	const viewHeight = capture.height;
	// 뷰가 그린 자리. (캔버스는 레터박스로 남는 곳이 검다, 검지 않은 화소를 감싸는 사각형)
	let viewLeft = viewWidth;
	let viewRight = -1;
	let viewBottom = viewHeight;
	let viewTop = -1;
	for (let pixelY = 0; pixelY < viewHeight; pixelY++) {
		for (let pixelX = 0; pixelX < viewWidth; pixelX++) {
			const index = (pixelY * viewWidth + pixelX) * 4;
			if (capture.pixels[index] !== 0 || capture.pixels[index + 1] !== 0 || capture.pixels[index + 2] !== 0) {
				viewLeft = System.Math.min(viewLeft, pixelX);
				viewRight = System.Math.max(viewRight, pixelX);
				viewBottom = System.Math.min(viewBottom, pixelY);
				viewTop = System.Math.max(viewTop, pixelY);
			}
		}
	}
	const readViewPixel = (ndcX, ndcY) => {
		const pixelX = System.Math.floor(viewLeft + (ndcX * 0.5 + 0.5) * (viewRight + 1 - viewLeft));
		const pixelY = System.Math.floor(viewBottom + (ndcY * 0.5 + 0.5) * (viewTop + 1 - viewBottom));
		const index = (pixelY * viewWidth + pixelX) * 4;
		return [capture.pixels[index], capture.pixels[index + 1], capture.pixels[index + 2]];
	};
	check(viewRight - viewLeft > 100 && viewTop - viewBottom > 50, "ToonView3D " + name + ": 뷰 자리 " + viewLeft + ", " + viewBottom + " ~ " + viewRight + ", " + viewTop);
	const boxPixel = readViewPixel(0, 0);
	const backgroundPixel = readViewPixel(-0.8, -0.8);
	console.log("  ToonView3D " + name + ": 앞 사각형 " + readViewPixel(0.7, 0.7) + ", 상자 " + boxPixel + ", 바탕 " + backgroundPixel);
	check(isSameColor(readViewPixel(0.7, 0.7), frontColor), "ToonView3D " + name + ": 후처리 뒤 사각형은 톤매핑 없는 색");
	check(!isSameColor(boxPixel, backgroundPixel), "ToonView3D " + name + ": 상자를 그림");
}
if (process.env.SCREEN_DUMP_PATH) {
	for (const name of ["none", "rects", "rectsOnTop"]) {
		fs.writeFileSync(process.env.SCREEN_DUMP_PATH + "_" + name + ".rgba", Buffer.from(captures.configurations.multisample[name]));
	}
	fs.writeFileSync(process.env.SCREEN_DUMP_PATH + "_queue.rgba", Buffer.from(queue.ballFront));
}
console.log("툰 후처리 뒤 그리기 크롬 시험 통과 (" + checkCount + " 검사)");

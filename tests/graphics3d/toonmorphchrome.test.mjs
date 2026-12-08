//==============================================================================
// 툰 모프 타깃의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonmorphchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 구 둘 가운데 왼쪽 구만 위로 올리는 모프 타깃을 지어 그림자, 껍데기 바깥선, 화면 공간 바깥선과 함께 그린다.
//   가중치 0 이나 가중치를 주지 않은 그리기는 모프 타깃이 없는 모형과 화소가 바이트까지 같다. (모프를 넣기 전과 같은 프로그램)
//   가중치 1 은 처음부터 올린 자리에 지은 모형과 같다. 몸, 껍데기 바깥선만, 그림자만, 화면 공간 바깥선만, 인스턴스 그리기, 그리기 줄(자동 인스턴싱과 그림자 캐시)을 따로 견준다.
//   바뀐 화소는 왼쪽 구 쪽에만 있다. (오른쪽 구 쪽은 그대로)
// - 예제 toonshading 의 VRM 을 readGlbArrays 로 읽은 툰 모형과, 예제처럼 SkinnedModel 로 읽은 모형에 같은 표정(VRM preset 의 바인딩) 가중치를 주고,
//   툰 몸 정점 셰이더(TOON_MORPH_GLSL)와 예제의 MORPH_GLSL 이 낸 꼭짓점 자리와 노멀을 변환 피드백으로 받아 견준다.
// - GL 오류 없음. SCREEN_DUMP_PATH 를 주면 찍은 그림을 .rgba 로 남긴다. (화면 견주기)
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
const repositoryPath = process.env.TOON_MORPH_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
const width = 240;
const height = 240;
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
		response.end("<!doctype html><title>toon morph</title><body><canvas id=\"canvas\" width=\"" + width + "\" height=\"" + height + "\"></canvas></body>");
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
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	captures = await page.evaluate(async (width, height) => {
		const engine = await import("/import.js");
		const { ToonRenderer, ToonScreenOutline, ToonOutlineWidthUnit, ToonDrawQueue, MeshBuilder, createSphereGeometry, createBoxGeometry, ShadowMap, Camera3D, Matrix4, Vector3, VERTEX_FLOAT_COUNT, readGlbArrays, composeToonProgramSources, TOON_ATTRIBUTE_LOCATIONS, SkinnedModel, SkinnedModelRenderer, MORPH_GLSL } = engine;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const result = {};

		// 1. 구 둘. (왼쪽 구만 모프 타깃 lift 로 0.25 올린다, 자리를 1/1024 칸에 맞춰 올린 자리가 실수로 꼭 맞게)
		const renderer = new ToonRenderer(webGL2RenderingContext);
		const sunDirection = [-0.3, -1, -0.5];
		renderer.setSunDirection(sunDirection);
		renderer.setOutlineColor([0.1, 0.05, 0.1, 1]);
		const screenOutline = new ToonScreenOutline(webGL2RenderingContext);
		screenOutline.setWidth(2, ToonOutlineWidthUnit.pixel);
		screenOutline.setCrease(50, 1, 0.8);
		const shadowMap = new ShadowMap(webGL2RenderingContext, 512);
		const sourceSphere = createSphereGeometry(0.35, 32, 20);
		const sphere = { positions: sourceSphere.positions.map((value) => Math.round(value * 1024) / 1024), normals: sourceSphere.normals, indices: sourceSphere.indices };
		const lift = 0.25;
		const buildSpheres = (leftY, isMorphed) => {
			const builder = new MeshBuilder();
			const leftMatrix = Matrix4.createTranslation(-0.55, leftY, 0);
			const firstVertex = builder.getVertexCount();
			const firstOutlineVertex = builder.getOutlineVertexCount();
			builder.addPart(sphere, leftMatrix, "#f0d0b0", { outlineWidth: 0.03 });
			const leftVertexCount = builder.getVertexCount() - firstVertex;
			const leftOutlineCount = builder.getOutlineVertexCount() - firstOutlineVertex;
			builder.addPart(sphere, Matrix4.createTranslation(0.55, 0.5, 0), "#b0d0f0", { outlineWidth: 0.03 });
			if (isMorphed) {
				const positionDeltas = new Float32Array(leftVertexCount * 3);
				for (let vertexIndex = 0; vertexIndex < leftVertexCount; ++vertexIndex) {
					positionDeltas[vertexIndex * 3 + 1] = lift;
				}
				const outlineDeltas = new Float32Array(leftOutlineCount * 3);
				for (let vertexIndex = 0; vertexIndex < leftOutlineCount; ++vertexIndex) {
					outlineDeltas[vertexIndex * 3 + 1] = lift;
				}
				builder.addMorphTargets(firstVertex, [{ name: "lift", positionDeltas: positionDeltas, normalDeltas: null }], leftMatrix);
				builder.addOutlineMorphTargets(firstOutlineVertex, [{ name: "lift", positionDeltas: outlineDeltas }], leftMatrix);
			}
			return { arrays: builder.readArrays(), leftVertexCount: leftVertexCount, leftOutlineCount: leftOutlineCount };
		};
		const morphBuild = buildSpheres(0.5, true);
		result.leftVertexCount = morphBuild.leftVertexCount;
		result.leftOutlineCount = morphBuild.leftOutlineCount;
		result.morphVertexRange = morphBuild.arrays.morphVertexRange;
		result.outlineMorphVertexRange = morphBuild.arrays.outlineMorphVertexRange;
		const morphMesh = renderer.createMesh(morphBuild.arrays);
		const plainMesh = renderer.createMesh(buildSpheres(0.5, false).arrays);
		const bakedMesh = renderer.createMesh(buildSpheres(0.5 + lift, false).arrays);
		result.morphTargetNames = morphMesh.morphTargetNames;
		result.liftIndex = renderer.getMorphTargetIndex(morphMesh, "lift");
		result.missingIndex = renderer.getMorphTargetIndex(morphMesh, "missing");
		const floorBuilder = new MeshBuilder();
		floorBuilder.addPart(createBoxGeometry(4, 0.1, 4), Matrix4.createTranslation(0, -0.05, 0), "#a8b8a0", { hasOutline: false });
		const floorMesh = renderer.createMesh(floorBuilder.readArrays());
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 1.6, 3.2), Vector3.create(0, 0.45, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.75, width / height, 0.1, 30);
		const identity = Matrix4.createIdentity();
		const readPixels = () => {
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			return Array.from(pixels);
		};
		const clear = () => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			webGL2RenderingContext.clearColor(0.85, 0.88, 0.92, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
		};
		const drawShadows = (mesh, options) => {
			shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(sunDirection[0], sunDirection[1], sunDirection[2]), 2.5, 0.5, 20);
			renderer.beginShadowPass(shadowMap);
			renderer.drawMesh(floorMesh, identity);
			renderer.drawMesh(mesh, identity, options);
			renderer.endShadowPass();
			renderer.setShadow(shadowMap, 0.8);
		};
		// 그림자, 화면 공간 바깥선, 몸과 껍데기를 모두 그린 한 장.
		const readFullFrame = (mesh, options) => {
			clear();
			drawShadows(mesh, options);
			if (screenOutline.beginLineIds(viewMatrix, projectionMatrix)) {
				screenOutline.drawMesh(floorMesh, identity, 2, { hasScreenOutline: false });
				screenOutline.drawMesh(mesh, identity, 1, options);
				screenOutline.endLineIds();
			}
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(floorMesh, identity);
			renderer.drawMesh(mesh, identity, options);
			renderer.endFrame();
			screenOutline.drawOutline();
			return readPixels();
		};
		// 껍데기 바깥선만.
		const readOutlineFrame = (mesh, options) => {
			clear();
			renderer.setShadow(null);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMeshOutline(mesh, identity, options);
			renderer.endFrame();
			return readPixels();
		};
		// 바닥이 받는 그림자만.
		const readShadowFrame = (mesh, options) => {
			clear();
			drawShadows(mesh, options);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(floorMesh, identity);
			renderer.endFrame();
			return readPixels();
		};
		// 화면 공간 바깥선만. (몸은 그리지 않고 선만 섞는다)
		const readScreenOutlineFrame = (mesh, options) => {
			clear();
			if (screenOutline.beginLineIds(viewMatrix, projectionMatrix)) {
				screenOutline.drawMesh(mesh, identity, 1, options);
				screenOutline.endLineIds();
			}
			screenOutline.drawOutline();
			return readPixels();
		};
		// 인스턴스 그리기 둘. (앞과 뒤)
		const readInstancedFrame = (mesh, options) => {
			clear();
			renderer.setShadow(null);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMeshInstanced(mesh, [{ modelMatrix: identity }, { modelMatrix: Matrix4.createTranslation(0, 0, -1.2) }], options);
			renderer.endFrame();
			return readPixels();
		};
		// 그리기 줄. (같은 모형 둘을 다른 가중치로, 그림자 캐시의 드리우개 기록과 자동 인스턴싱을 거친다)
		const queue = new ToonDrawQueue();
		const camera = new Camera3D();
		camera.setMatrices(viewMatrix, projectionMatrix);
		const readQueueFrame = (frontMesh, frontOptions, backMesh, backOptions) => {
			clear();
			queue.clear();
			queue.addMesh(floorMesh, identity, {});
			queue.addMesh(frontMesh, identity, frontOptions);
			queue.addMesh(backMesh, Matrix4.createTranslation(0, 0, -1.2), backOptions);
			shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(sunDirection[0], sunDirection[1], sunDirection[2]), 2.5, 0.5, 20);
			queue.drawShadows(renderer, shadowMap);
			renderer.setShadow(shadowMap, 0.8);
			queue.draw(renderer, camera);
			return readPixels();
		};
		// 화면 공간 바깥선을 맡긴 그리기 줄. (같은 모형 둘을 다른 가중치로, 선의 판 자동 인스턴싱이 첫 모형의 가중치로 둘을 묶지 않는다)
		const lineQueue = new ToonDrawQueue();
		lineQueue.setScreenOutline(screenOutline);
		const readLineQueueFrame = (frontMesh, frontOptions, backMesh, backOptions) => {
			clear();
			lineQueue.clear();
			lineQueue.addMesh(frontMesh, identity, frontOptions);
			lineQueue.addMesh(backMesh, Matrix4.createTranslation(0, 0, -1.2), backOptions);
			renderer.setShadow(null);
			lineQueue.draw(renderer, camera);
			return readPixels();
		};
		const weightOne = new Float32Array([1]);
		const weightZero = new Float32Array([0]);
		result.plain = readFullFrame(plainMesh, {});
		result.morphZero = readFullFrame(morphMesh, { morphWeights: weightZero });
		result.morphDefault = readFullFrame(morphMesh, {});
		result.morphOne = readFullFrame(morphMesh, { morphWeights: weightOne });
		result.baked = readFullFrame(bakedMesh, {});
		result.morphHalf = readFullFrame(morphMesh, { morphWeights: [0.5] });
		result.outlineMorphZero = readOutlineFrame(morphMesh, { morphWeights: weightZero });
		result.outlineMorphOne = readOutlineFrame(morphMesh, { morphWeights: weightOne });
		result.outlineBaked = readOutlineFrame(bakedMesh, {});
		result.shadowMorphZero = readShadowFrame(morphMesh, { morphWeights: weightZero });
		result.shadowMorphOne = readShadowFrame(morphMesh, { morphWeights: weightOne });
		result.shadowBaked = readShadowFrame(bakedMesh, {});
		result.screenMorphZero = readScreenOutlineFrame(morphMesh, { morphWeights: weightZero });
		result.screenMorphOne = readScreenOutlineFrame(morphMesh, { morphWeights: weightOne });
		result.screenBaked = readScreenOutlineFrame(bakedMesh, {});
		result.instancedMorphOne = readInstancedFrame(morphMesh, { morphWeights: weightOne });
		result.instancedBaked = readInstancedFrame(bakedMesh, {});
		result.queueMorph = readQueueFrame(morphMesh, { morphWeights: weightOne }, morphMesh, { morphWeights: weightZero });
		result.queueBaked = readQueueFrame(bakedMesh, {}, plainMesh, {});
		result.lineQueueMorph = readLineQueueFrame(morphMesh, { morphWeights: weightZero }, morphMesh, { morphWeights: weightOne });
		result.lineQueueBaked = readLineQueueFrame(plainMesh, {}, bakedMesh, {});
		// 가중치를 그 자리에서 바꾼 배열도 다음 그리기에 걸린다. (그림자 캐시 기록이 가중치를 본다)
		const changingWeights = new Float32Array([0]);
		const changingOptions = { morphWeights: changingWeights };
		readQueueFrame(morphMesh, changingOptions, plainMesh, {});
		changingWeights[0] = 1;
		result.queueChanged = readQueueFrame(morphMesh, changingOptions, plainMesh, {});
		result.queueChangedBaked = readQueueFrame(bakedMesh, {}, plainMesh, {});
		// 모형의 기본 가중치. (꼴에 주지 않으면 이것, 그리기 줄은 같은 모형 둘을 묶는다)
		morphMesh.morphWeights[0] = 1;
		result.defaultOne = readFullFrame(morphMesh, {});
		result.queueDefault = readQueueFrame(morphMesh, {}, morphMesh, {});
		result.queueDefaultBaked = readQueueFrame(bakedMesh, {}, bakedMesh, {});
		morphMesh.morphWeights[0] = 0;
		result.restored = readFullFrame(morphMesh, {});
		result.sceneError = webGL2RenderingContext.getError();

		// 2. 예제 toonshading 의 VRM. (같은 표정 가중치로 툰 몸 셰이더와 예제의 MORPH_GLSL 을 맞대 본다)
		const arrayBuffer = await (await fetch("/examples/toonshading/assets/VRM1_Constraint_Twist_Sample.vrm")).arrayBuffer();
		const arrays = readGlbArrays(arrayBuffer);
		const vrmMesh = renderer.createMesh(arrays);
		const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
		const skinnedModel = new SkinnedModel(webGL2RenderingContext, skinnedModelRenderer.getShaderProgram());
		await skinnedModel.parseBinary(arrayBuffer);
		skinnedModel.update(0);
		result.loadError = webGL2RenderingContext.getError();
		// 예제처럼 VRM preset 의 바인딩에서 타깃 이름과 가중치를 읽는다. (happy 1, blink 0.5)
		const jsonLength = new DataView(arrayBuffer).getUint32(12, true);
		const vrmDocument = JSON.parse(new TextDecoder().decode(new Uint8Array(arrayBuffer, 20, jsonLength)));
		const presetTable = vrmDocument.extensions.VRMC_vrm.expressions.preset;
		const weightTable = new Map();
		for (const [presetName, presetWeight] of [["happy", 1], ["blink", 0.5], ["aa", 0.35]]) {
			for (const bind of presetTable[presetName].morphTargetBinds) {
				const meshIndex = vrmDocument.nodes[bind.node].mesh;
				const targetName = vrmDocument.meshes[meshIndex].extras.targetNames[bind.index];
				weightTable.set(targetName, (weightTable.get(targetName) ?? 0) + presetWeight * (bind.weight !== undefined ? bind.weight : 1));
			}
		}
		const vrmWeights = new Float32Array(vrmMesh.morphTargetNames.length);
		for (const [targetName, weight] of weightTable) {
			skinnedModel.setMorphWeight(targetName, weight);
			vrmWeights[renderer.getMorphTargetIndex(vrmMesh, targetName)] = weight;
		}
		result.vrmWeightCount = weightTable.size;
		result.vrmTargetCount = vrmMesh.morphTargetNames.length;
		result.vrmMorphVertexRange = vrmMesh.morph !== null ? [vrmMesh.morph.firstVertex, vrmMesh.morph.vertexCount] : null;
		const gl = webGL2RenderingContext;
		// 변환 피드백으로 정점 셰이더의 두 출력을 받는 프로그램. (조각 셰이더는 빈 것)
		const createCaptureProgram = (vertexSource, varyings, attributeTable) => {
			const program = gl.createProgram();
			const vertexShader = gl.createShader(gl.VERTEX_SHADER);
			gl.shaderSource(vertexShader, vertexSource);
			gl.compileShader(vertexShader);
			if (!gl.getShaderParameter(vertexShader, gl.COMPILE_STATUS)) {
				throw new Error(gl.getShaderInfoLog(vertexShader));
			}
			const fragmentShader = gl.createShader(gl.FRAGMENT_SHADER);
			gl.shaderSource(fragmentShader, "#version 300 es\nprecision highp float;\nout vec4 fragmentColor;\nvoid main() {\n\tfragmentColor = vec4(1.0);\n}\n");
			gl.compileShader(fragmentShader);
			gl.attachShader(program, vertexShader);
			gl.attachShader(program, fragmentShader);
			for (const [name, location] of Object.entries(attributeTable)) {
				gl.bindAttribLocation(program, location, name);
			}
			gl.transformFeedbackVaryings(program, varyings, gl.INTERLEAVED_ATTRIBS);
			gl.linkProgram(program);
			if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
				throw new Error(gl.getProgramInfoLog(program));
			}
			return program;
		};
		const capture = (program, vertexArray, vertexCount) => {
			const buffer = gl.createBuffer();
			gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buffer);
			gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, vertexCount * 6 * 4, gl.STATIC_READ);
			const transformFeedback = gl.createTransformFeedback();
			gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, transformFeedback);
			gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
			gl.enable(gl.RASTERIZER_DISCARD);
			gl.bindVertexArray(vertexArray);
			gl.beginTransformFeedback(gl.POINTS);
			gl.drawArrays(gl.POINTS, 0, vertexCount);
			gl.endTransformFeedback();
			gl.disable(gl.RASTERIZER_DISCARD);
			gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
			gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
			gl.bindVertexArray(null);
			const values = new Float32Array(vertexCount * 6);
			gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buffer);
			gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, values);
			gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
			gl.deleteBuffer(buffer);
			gl.deleteTransformFeedback(transformFeedback);
			return values;
		};
		// 툰 쪽: 엔진이 짓는 모프 몸 정점 셰이더 그대로. (모형 행렬 단위, 뼈대 없음, 월드 자리 = 모프한 자리)
		const toonSources = composeToonProgramSources(null, null, false, renderer.getColorSpace(), [], true);
		const toonProgram = createCaptureProgram(toonSources.solidVertexShader, ["worldPosition", "worldNormal"], TOON_ATTRIBUTE_LOCATIONS);
		gl.useProgram(toonProgram);
		const blockBuffers = [];
		const blockCount = gl.getProgramParameter(toonProgram, gl.ACTIVE_UNIFORM_BLOCKS);
		for (let blockIndex = 0; blockIndex < blockCount; ++blockIndex) {
			const blockBuffer = gl.createBuffer();
			gl.bindBuffer(gl.UNIFORM_BUFFER, blockBuffer);
			gl.bufferData(gl.UNIFORM_BUFFER, gl.getActiveUniformBlockParameter(toonProgram, blockIndex, gl.UNIFORM_BLOCK_DATA_SIZE), gl.STATIC_DRAW);
			gl.uniformBlockBinding(toonProgram, blockIndex, 10 + blockIndex);
			gl.bindBufferBase(gl.UNIFORM_BUFFER, 10 + blockIndex, blockBuffer);
			blockBuffers.push(blockBuffer);
		}
		gl.uniformMatrix4fv(gl.getUniformLocation(toonProgram, "modelMatrix"), false, Matrix4.createIdentity().getElements());
		gl.uniform1f(gl.getUniformLocation(toonProgram, "skinned"), 0);
		gl.uniform1f(gl.getUniformLocation(toonProgram, "instanced"), 0);
		const writeToonMorph = (weights) => {
			const morph = vrmMesh.morph;
			gl.uniform1i(gl.getUniformLocation(toonProgram, "morphTargetCount"), morph.targetCount);
			gl.uniform1i(gl.getUniformLocation(toonProgram, "morphRowsPerTarget"), morph.rowsPerTarget);
			gl.uniform1i(gl.getUniformLocation(toonProgram, "morphTextureWidth"), morph.textureWidth);
			gl.uniform1i(gl.getUniformLocation(toonProgram, "morphFirstVertex"), morph.firstVertex);
			gl.uniform1i(gl.getUniformLocation(toonProgram, "morphVertexCount"), morph.vertexCount);
			const weightValues = new Float32Array(96);
			weightValues.set(weights.subarray(0, Math.min(96, weights.length)));
			gl.uniform4fv(gl.getUniformLocation(toonProgram, "morphWeights[0]"), weightValues);
			gl.uniform1i(gl.getUniformLocation(toonProgram, "morphTexture"), 22);
			gl.activeTexture(gl.TEXTURE22);
			gl.bindTexture(gl.TEXTURE_2D, morph.texture);
			gl.activeTexture(gl.TEXTURE0);
		};
		const vertexCount = arrays.vertexData.length / VERTEX_FLOAT_COUNT;
		writeToonMorph(new Float32Array(vrmWeights.length));
		const toonRest = capture(toonProgram, vrmMesh.bodyVertexArray, vertexCount);
		writeToonMorph(vrmWeights);
		const toonMorphed = capture(toonProgram, vrmMesh.bodyVertexArray, vertexCount);
		// 예제 쪽: 예제가 SkinnedModelRenderer 와 같이 넣는 MORPH_GLSL 그대로. (모프한 자리와 노멀을 그대로 받는다)
		const exampleSource = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 1) in vec3 vertexNormal;
out vec3 capturedPosition;
out vec3 capturedNormal;
${MORPH_GLSL}
void main() {
	vec3 morphedPosition = vertexPosition;
	vec3 morphedNormal = vertexNormal;
	applyMorphTargets(morphedPosition, morphedNormal);
	capturedPosition = morphedPosition;
	capturedNormal = morphedNormal;
	gl_Position = vec4(0.0);
}
`;
		const exampleProgram = createCaptureProgram(exampleSource, ["capturedPosition", "capturedNormal"], {});
		const exampleShader = { getUniformLocation: (name) => gl.getUniformLocation(exampleProgram, name) };
		const faceDrawableList = skinnedModel.getDrawableList().filter((drawable) => drawable.morphTexture !== null && drawable.morphTargetList.length > 0);
		const exampleCaptureList = [];
		gl.useProgram(exampleProgram);
		for (const drawable of faceDrawableList) {
			skinnedModelRenderer.applyMorphUniforms(exampleShader, drawable);
			exampleCaptureList.push(capture(exampleProgram, drawable.vertexArray, drawable.vertexCount));
		}
		result.faceDrawableCount = faceDrawableList.length;
		result.captureError = gl.getError();
		// 예제 판의 꼭짓점을 차례로 이어 툰 모형의 모프 범위와 맞댄다. (둘 다 GLB 프리미티브 차례, 쉬는 자리가 같은지 먼저 본다)
		const exampleVertexCount = exampleCaptureList.reduce((sum, values) => sum + values.length / 6, 0);
		result.exampleVertexCount = exampleVertexCount;
		let restDifference = 0;
		let positionDifference = 0;
		let normalDifference = 0;
		let movedCount = 0;
		let largestMove = 0;
		let outsideMoveCount = 0;
		const firstVertex = vrmMesh.morph.firstVertex;
		let exampleVertex = 0;
		for (const values of exampleCaptureList) {
			for (let localIndex = 0; localIndex < values.length / 6; ++localIndex) {
				const toonIndex = firstVertex + exampleVertex;
				exampleVertex += 1;
				const vertexOffset = toonIndex * VERTEX_FLOAT_COUNT;
				for (let axis = 0; axis < 3; ++axis) {
					restDifference = Math.max(restDifference, Math.abs(arrays.vertexData[vertexOffset + axis] - toonRest[toonIndex * 6 + axis]));
					positionDifference = Math.max(positionDifference, Math.abs(values[localIndex * 6 + axis] - toonMorphed[toonIndex * 6 + axis]));
				}
				const normalX = values[localIndex * 6 + 3];
				const normalY = values[localIndex * 6 + 4];
				const normalZ = values[localIndex * 6 + 5];
				const normalLength = Math.hypot(normalX, normalY, normalZ);
				normalDifference = Math.max(normalDifference, Math.abs(normalX / normalLength - toonMorphed[toonIndex * 6 + 3]), Math.abs(normalY / normalLength - toonMorphed[toonIndex * 6 + 4]), Math.abs(normalZ / normalLength - toonMorphed[toonIndex * 6 + 5]));
				const move = Math.hypot(toonMorphed[toonIndex * 6] - toonRest[toonIndex * 6], toonMorphed[toonIndex * 6 + 1] - toonRest[toonIndex * 6 + 1], toonMorphed[toonIndex * 6 + 2] - toonRest[toonIndex * 6 + 2]);
				largestMove = Math.max(largestMove, move);
				movedCount += move > 1e-6 ? 1 : 0;
			}
		}
		// 모프 범위 밖 꼭짓점(몸, 머리카락)은 움직이지 않는다.
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			if (vertexIndex >= firstVertex && vertexIndex < firstVertex + vrmMesh.morph.vertexCount) {
				continue;
			}
			for (let axis = 0; axis < 3; ++axis) {
				if (toonMorphed[vertexIndex * 6 + axis] !== toonRest[vertexIndex * 6 + axis]) {
					outsideMoveCount += 1;
					break;
				}
			}
		}
		result.restDifference = restDifference;
		result.positionDifference = positionDifference;
		result.normalDifference = normalDifference;
		result.movedCount = movedCount;
		result.largestMove = largestMove;
		result.outsideMoveCount = outsideMoveCount;
		for (const blockBuffer of blockBuffers) {
			gl.deleteBuffer(blockBuffer);
		}
		// 쓰는 중인 프로그램(exampleProgram)은 풀고 지운다. 지워도 GL 은 다른 프로그램을 쓰게 할 때까지 그것을 쓰는 프로그램으로 남기고,
		// 렌더러가 그림자 판 앞에 적어 둔 쓰는 프로그램을 끝에 되돌리면 지운 프로그램이라 INVALID_OPERATION 이 난다. (엔진 ShaderProgram.destroy 와 같은 꼴)
		gl.useProgram(null);
		gl.deleteProgram(toonProgram);
		gl.deleteProgram(exampleProgram);
		// VRM 을 툰 렌더러로 그려 GL 오류가 없는지. (몸, 껍데기 없음, 그림자, 화면 공간 바깥선)
		clear();
		result.vrmClearError = gl.getError();
		drawShadows(vrmMesh, { morphWeights: vrmWeights });
		result.vrmShadowPassError = gl.getError();
		if (screenOutline.beginLineIds(viewMatrix, projectionMatrix)) {
			screenOutline.drawMesh(vrmMesh, identity, 1, { morphWeights: vrmWeights });
			screenOutline.endLineIds();
		}
		result.vrmShadowError = gl.getError();
		renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
		renderer.drawMesh(vrmMesh, identity, { morphWeights: vrmWeights });
		renderer.endFrame();
		screenOutline.drawOutline();
		result.vrmError = gl.getError();
		renderer.deleteMesh(vrmMesh);
		renderer.deleteMesh(morphMesh);
		renderer.deleteMesh(plainMesh);
		renderer.deleteMesh(bakedMesh);
		renderer.deleteMesh(floorMesh);
		skinnedModel.destroy();
		screenOutline.destroy();
		result.finalError = gl.getError();
		return result;
	}, width, height);
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

if (process.env.SCREEN_DUMP_PATH) {
	for (const name of ["plain", "morphOne", "baked", "morphHalf", "outlineMorphOne", "shadowMorphOne", "screenMorphOne", "queueMorph"]) {
		fs.writeFileSync(path.join(process.env.SCREEN_DUMP_PATH, "toonmorph_" + name + ".rgba"), System.Buffer.from(captures[name]));
	}
}
// 다른 화소 수와 가장 큰 차이. (minimumX 부터 오른쪽만 볼 수 있다)
const compare = (first, second, minimumX = 0) => {
	let differentCount = 0;
	let largestDifference = 0;
	for (let pixelY = 0; pixelY < height; pixelY++) {
		for (let pixelX = minimumX; pixelX < width; pixelX++) {
			const index = (pixelY * width + pixelX) * 4;
			const difference = System.Math.max(System.Math.abs(first[index] - second[index]), System.Math.abs(first[index + 1] - second[index + 1]), System.Math.abs(first[index + 2] - second[index + 2]));
			if (difference > 0) {
				differentCount++;
				largestDifference = System.Math.max(largestDifference, difference);
			}
		}
	}
	return { differentCount, largestDifference };
};
const describe = (result) => result.differentCount + " 화소, 가장 큰 차이 " + result.largestDifference;

check(captures.sceneError === 0, "구 장면 GL 오류 없음 (" + captures.sceneError + ")");
check(captures.loadError === 0 && captures.captureError === 0 && captures.vrmClearError === 0 && captures.vrmShadowPassError === 0 && captures.vrmShadowError === 0 && captures.vrmError === 0 && captures.finalError === 0, "VRM 읽기, 맞대기, 화면 비우기, 그림자, 선의 판, 몸 그리기, 지우기 GL 오류 없음 (" + [captures.loadError, captures.captureError, captures.vrmClearError, captures.vrmShadowPassError, captures.vrmShadowError, captures.vrmError, captures.finalError].join(", ") + ")");
check(captures.liftIndex === 0 && captures.missingIndex === -1 && captures.morphTargetNames.join() === "lift", "타깃 이름과 차례");
check(captures.morphVertexRange[0] === 0 && captures.morphVertexRange[1] === captures.leftVertexCount, "몸 모프 범위가 왼쪽 구 꼭짓점 (" + captures.morphVertexRange + ")");
check(captures.outlineMorphVertexRange[0] === 0 && captures.outlineMorphVertexRange[1] === captures.leftOutlineCount, "껍데기 모프 범위가 왼쪽 구 껍데기 (" + captures.outlineMorphVertexRange + ")");
// 끄면 바이트 그대로.
const zeroResult = compare(captures.morphZero, captures.plain);
check(zeroResult.differentCount === 0, "가중치 0 은 모프 없는 모형과 바이트까지 같음 (" + describe(zeroResult) + ")");
const defaultResult = compare(captures.morphDefault, captures.plain);
check(defaultResult.differentCount === 0, "가중치를 주지 않으면(기본 0) 모프 없는 모형과 바이트까지 같음 (" + describe(defaultResult) + ")");
const restoredResult = compare(captures.restored, captures.plain);
check(restoredResult.differentCount === 0, "기본 가중치를 0 으로 되돌리면 바이트까지 같음 (" + describe(restoredResult) + ")");
// 켜면 올린 모형과 같다. (몸, 그림자, 껍데기, 화면 공간 바깥선을 모두 그린 장)
const oneResult = compare(captures.morphOne, captures.baked);
check(oneResult.differentCount === 0, "가중치 1 은 처음부터 올려 지은 모형과 같음 (" + describe(oneResult) + ")");
const movedResult = compare(captures.morphOne, captures.plain);
check(movedResult.differentCount > 500, "가중치 1 은 화면이 바뀜 (" + describe(movedResult) + ")");
const rightResult = compare(captures.morphOne, captures.plain, System.Math.floor(width * 0.6));
check(rightResult.differentCount === 0, "바뀐 화소는 왼쪽 구 쪽에만 (오른쪽 40 %: " + describe(rightResult) + ")");
const halfResult = compare(captures.morphHalf, captures.plain);
const halfToOneResult = compare(captures.morphHalf, captures.morphOne);
check(halfResult.differentCount > 0 && halfToOneResult.differentCount > 0, "가중치 0.5 는 0 과 1 사이 (" + describe(halfResult) + ", " + describe(halfToOneResult) + ")");
// 패스마다 따라감.
const outlineResult = compare(captures.outlineMorphOne, captures.outlineBaked);
const outlineMovedResult = compare(captures.outlineMorphOne, captures.outlineMorphZero);
check(outlineResult.differentCount === 0 && outlineMovedResult.differentCount > 100, "껍데기 바깥선이 모프를 따라감 (올려 지은 것과 " + describe(outlineResult) + ", 가중치 0 과 " + describe(outlineMovedResult) + ")");
const shadowResult = compare(captures.shadowMorphOne, captures.shadowBaked);
const shadowMovedResult = compare(captures.shadowMorphOne, captures.shadowMorphZero);
check(shadowResult.differentCount === 0 && shadowMovedResult.differentCount > 50, "그림자가 모프를 따라감 (올려 지은 것과 " + describe(shadowResult) + ", 가중치 0 과 " + describe(shadowMovedResult) + ")");
const screenResult = compare(captures.screenMorphOne, captures.screenBaked);
const screenMovedResult = compare(captures.screenMorphOne, captures.screenMorphZero);
check(screenResult.differentCount === 0 && screenMovedResult.differentCount > 50, "화면 공간 바깥선(선의 판)이 모프를 따라감 (올려 지은 것과 " + describe(screenResult) + ", 가중치 0 과 " + describe(screenMovedResult) + ")");
const instancedResult = compare(captures.instancedMorphOne, captures.instancedBaked);
check(instancedResult.differentCount === 0, "인스턴스 그리기도 같은 가중치 (" + describe(instancedResult) + ")");
const queueResult = compare(captures.queueMorph, captures.queueBaked);
check(queueResult.differentCount === 0, "그리기 줄의 같은 모형 둘이 제 가중치로 그려짐 (묶지 않음, " + describe(queueResult) + ")");
const lineQueueResult = compare(captures.lineQueueMorph, captures.lineQueueBaked);
check(lineQueueResult.differentCount === 0, "화면 공간 바깥선을 맡긴 그리기 줄의 같은 모형 둘이 선의 판에도 제 가중치로 그려짐 (묶지 않음, " + describe(lineQueueResult) + ")");
const queueChangedResult = compare(captures.queueChanged, captures.queueChangedBaked);
check(queueChangedResult.differentCount === 0, "그 자리에서 고친 가중치가 그림자 캐시와 몸에 걸림 (" + describe(queueChangedResult) + ")");
const defaultOneResult = compare(captures.defaultOne, captures.baked);
check(defaultOneResult.differentCount === 0, "모형의 기본 가중치 1 은 올려 지은 모형과 같음 (" + describe(defaultOneResult) + ")");
const queueDefaultResult = compare(captures.queueDefault, captures.queueDefaultBaked);
check(queueDefaultResult.differentCount === 0, "기본 가중치는 그리기 줄이 묶어 그려도 같음 (" + describe(queueDefaultResult) + ")");
// 예제 VRM 맞대기.
check(captures.vrmTargetCount === 57 && captures.vrmWeightCount >= 3, "VRM 타깃 수 57, 표정 바인딩 타깃 (" + captures.vrmTargetCount + ", " + captures.vrmWeightCount + ")");
check(captures.faceDrawableCount > 0 && captures.exampleVertexCount === captures.vrmMorphVertexRange[1], "예제 모프 판의 꼭짓점 수가 툰 모프 범위와 같음 (" + captures.exampleVertexCount + ", " + captures.vrmMorphVertexRange + ")");
check(captures.restDifference === 0, "쉬는 자리가 같음 (가장 큰 차이 " + captures.restDifference + ")");
check(captures.positionDifference === 0, "표정 건 꼭짓점 자리가 예제 MORPH_GLSL 과 같음 (가장 큰 차이 " + captures.positionDifference + ")");
check(captures.normalDifference < 1e-6, "표정 건 노멀이 예제 MORPH_GLSL 과 같음 (가장 큰 차이 " + captures.normalDifference + ")");
check(captures.movedCount > 1000 && captures.largestMove > 0.001, "표정으로 꼭짓점이 움직임 (" + captures.movedCount + " 개, 가장 큰 " + captures.largestMove.toFixed(5) + ")");
check(captures.outsideMoveCount === 0, "모프 범위 밖 꼭짓점은 그대로 (" + captures.outsideMoveCount + ")");
console.log("툰 모프 타깃 크롬 시험 통과 (끔 바이트 같음, 켬 " + movedResult.differentCount + " 화소 바뀜 왼쪽만, 껍데기, 그림자, 화면 바깥선, 인스턴스, 그리기 줄이 올려 지은 모형과 같음, VRM 꼭짓점 " + captures.exampleVertexCount + " 개 예제와 자리 차이 " + captures.positionDifference + " 노멀 차이 " + captures.normalDifference.toExponential(2) + ", 움직인 꼭짓점 " + captures.movedCount + " 개, " + checkCount + " 개 확인)");

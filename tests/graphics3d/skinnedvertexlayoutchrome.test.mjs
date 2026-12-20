//==============================================================================
// 스킨 모형 꼭짓점 꼴의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/skinnedvertexlayoutchrome.test.mjs)
// - 러스트 판 짝: tests/skinnedvertexlayout.rs. (같은 장면, 같은 셰이더, 같은 검사)
// - SkinnedModel 드로어블의 버텍스 어레이는 엔진 표준 꼭짓점 꼴(ATTRIBUTE_LOCATIONS_3D: 0 위치, 1 노멀, 5 관절 vec4, 6 가중치, 12 UV 와 2 번 UV)이다.
//   옛 꼴(0 위치, 1 노멀, 2 vertexTextureCoordinate, 3 관절 uvec4, 4 가중치)로 쓴 사용자 정점 셰이더는 그 꼴의 버텍스 어레이를 따로 지어 그린다.
// - 헤드리스 크롬(창을 띄우지 않는다, 소리 끔)의 160 x 120 캔버스에 예제 ancientmountain 의 fox.glb (걷기 0.4 초)를 그려
//   엔진 렌더러, 옛 꼴 정점 셰이더(자리를 적은 것과 적지 않은 것), 모형을 다른 렌더러로 읽은 것(자산이 다른 꼴의 버텍스 어레이를 나중에 지음)이 바이트까지 같은지 본다.
// - TEXCOORD_0, TEXCOORD_1 이 있고 노멀이 없는 사각형 GLB 를 지어 표준 꼴 사용자 정점 셰이더로 vertexUv 의 zw(2 번 UV)를 색으로 그린다. (평평한 노멀 풀기 길)
//   2 번 UV 가 없으면 zw 는 (0, 1) 이다. (툰 메시와 같다)
// - FBX 지오메트리에 UV 레이어가 둘이면 두 번째 것이 secondTextureCoordinates 다.
// - 엔진 프로그램의 꼴은 표준(null), 옛 꼴 프로그램의 꼴 열쇠는 이름과 자리와 정수 표시다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
		response.end("<!doctype html><title>skinnedvertexlayout</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
let result = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const System = globalThis;
		const { SkinnedModel, SkinnedModelRenderer, Matrix4, Vector3, JOINT_BLOCK_GLSL, MORPH_GLSL } = await import("/import.js");
		const { FbxLoader } = await import("/src/graphics3d/fbxloader.js");
		const width = 160;
		const height = 120;
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const errors = [];

		// 옛 꼴 정점 셰이더. (v0.4.2 엔진 스키닝 정점 셰이더 글 그대로, 자리를 적은 것과 적지 않은 것)
		const oldVertexShaderBody = `uniform mat4 modelMatrix;
uniform mat4 viewProjectionMatrix;
uniform mat4 lightViewProjectionMatrix;
${JOINT_BLOCK_GLSL}
out vec3 worldPosition;
out vec3 worldNormal;
out vec2 fragmentTextureCoordinate;
out vec4 lightSpacePosition;
${MORPH_GLSL}
void main() {
	vec3 safeNormal = dot(vertexNormal, vertexNormal) < 0.0001 ? vec3(0.0, 1.0, 0.0) : vertexNormal;
	vec3 morphedPosition = vertexPosition;
	vec3 morphedNormal = safeNormal;
	applyMorphTargets(morphedPosition, morphedNormal);
	mat4 skinMatrix = vertexWeights.x * jointMatrices[vertexJoints.x]
		+ vertexWeights.y * jointMatrices[vertexJoints.y]
		+ vertexWeights.z * jointMatrices[vertexJoints.z]
		+ vertexWeights.w * jointMatrices[vertexJoints.w];
	vec4 skinnedPosition = modelMatrix * skinMatrix * vec4(morphedPosition, 1.0);
	worldPosition = skinnedPosition.xyz;
	worldNormal = normalize(mat3(modelMatrix) * mat3(skinMatrix) * normalize(morphedNormal));
	fragmentTextureCoordinate = vertexTextureCoordinate;
	lightSpacePosition = lightViewProjectionMatrix * skinnedPosition;
	gl_Position = viewProjectionMatrix * skinnedPosition;
}`;
		const oldVertexShaderSource = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 1) in vec3 vertexNormal;
layout(location = 2) in vec2 vertexTextureCoordinate;
layout(location = 3) in uvec4 vertexJoints;
layout(location = 4) in vec4 vertexWeights;
` + oldVertexShaderBody;
		const unplacedVertexShaderSource = `#version 300 es
in vec3 vertexPosition;
in vec3 vertexNormal;
in vec2 vertexTextureCoordinate;
in uvec4 vertexJoints;
in vec4 vertexWeights;
` + oldVertexShaderBody;

		// 여우 한 장. (예제 glb_test 의 여우를 옆에서 가까이, 걷기 0.4 초)
		const viewMatrix = Matrix4.createLookAt(Vector3.create(110, 50, 0), Vector3.create(0, 40, 0), Vector3.up());
		const viewProjectionMatrix = Matrix4.createPerspective(System.Math.PI / 3, width / height, 0.1, 2000);
		viewProjectionMatrix.multiply(viewMatrix);
		const identityElements = Matrix4.createIdentity().getElements();
		function readFoxFrame(renderer, model) {
			gl.viewport(0, 0, width, height);
			gl.enable(gl.DEPTH_TEST);
			gl.enable(gl.CULL_FACE);
			gl.clearColor(0.16, 0.2, 0.26, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			renderer.setSunDirection(0.45, 0.76, 0.47);
			renderer.setFogRange(300, 800);
			renderer.draw(model, viewProjectionMatrix.getElements(), identityElements, 110, 50, 0);
			errors.push(gl.getError());
			const pixels = new System.Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		}
		function countDifferent(first, second) {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				if (first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] || first[index + 3] !== second[index + 3]) {
					count++;
				}
			}
			return count;
		}
		function countLit(pixels) {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				if (pixels[index] !== 41 || pixels[index + 1] !== 51 || pixels[index + 2] !== 66) {
					count++;
				}
			}
			return count;
		}
		async function loadFox(renderer) {
			const model = await SkinnedModel.loadFromUrl(gl, "/examples/ancientmountain/assets/fox.glb", renderer);
			model.playAnimation("Walk", 0);
			model.update(0.4);
			return model;
		}
		const standardRenderer = new SkinnedModelRenderer(gl);
		const oldRenderer = new SkinnedModelRenderer(gl, null, oldVertexShaderSource);
		const unplacedRenderer = new SkinnedModelRenderer(gl, null, unplacedVertexShaderSource);
		const standardModel = await loadFox(standardRenderer);
		const oldModel = await loadFox(oldRenderer);
		const standardPixels = readFoxFrame(standardRenderer, standardModel);
		const oldPixels = readFoxFrame(oldRenderer, oldModel);
		const crossPixels = readFoxFrame(oldRenderer, standardModel);
		const unplacedPixels = readFoxFrame(unplacedRenderer, standardModel);
		const oldModelStandardPixels = readFoxFrame(standardRenderer, oldModel);
		async function readHash(pixels) {
			let hashText = "";
			const digest = new System.Uint8Array(await System.crypto.subtle.digest("SHA-256", pixels));
			for (const value of digest) {
				hashText += value.toString(16).padStart(2, "0");
			}
			return hashText;
		}
		const standardLayout = SkinnedModel.readVertexLayout(standardRenderer.getShaderProgram());
		const depthLayout = SkinnedModel.readVertexLayout(standardRenderer.getDepthShaderProgram());
		const oldLayout = SkinnedModel.readVertexLayout(oldRenderer.getShaderProgram());
		const unplacedLayout = SkinnedModel.readVertexLayout(unplacedRenderer.getShaderProgram());

		// 2 번 UV 사각형. (화면을 덮는 사각형, 노멀 없음, UV (0.5, 0.5), 2 번 UV (0.25, 0.75), 번호 0 1 2 0 2 3)
		function buildQuadGlb(hasSecondUv) {
			const positions = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
			const firstUvs = [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
			const secondUvs = [0.25, 0.75, 0.25, 0.75, 0.25, 0.75, 0.25, 0.75];
			const binary = new System.ArrayBuffer(124);
			new System.Float32Array(binary, 0, 12).set(positions);
			new System.Float32Array(binary, 48, 8).set(firstUvs);
			new System.Float32Array(binary, 80, 8).set(secondUvs);
			new System.Uint16Array(binary, 112, 6).set([0, 1, 2, 0, 2, 3]);
			const attributes = { POSITION: 0, TEXCOORD_0: 1 };
			if (hasSecondUv) {
				attributes.TEXCOORD_1 = 2;
			}
			const json = {
				asset: { version: "2.0" },
				scenes: [{ nodes: [0] }],
				nodes: [{ mesh: 0 }],
				meshes: [{ primitives: [{ attributes: attributes, indices: 3 }] }],
				accessors: [
					{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] },
					{ bufferView: 1, componentType: 5126, count: 4, type: "VEC2" },
					{ bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
					{ bufferView: 3, componentType: 5123, count: 6, type: "SCALAR" },
				],
				bufferViews: [
					{ buffer: 0, byteOffset: 0, byteLength: 48 },
					{ buffer: 0, byteOffset: 48, byteLength: 32 },
					{ buffer: 0, byteOffset: 80, byteLength: 32 },
					{ buffer: 0, byteOffset: 112, byteLength: 12 },
				],
				buffers: [{ byteLength: 124 }],
			};
			let jsonText = System.JSON.stringify(json);
			while (jsonText.length % 4 !== 0) {
				jsonText += " ";
			}
			const jsonBytes = new System.TextEncoder().encode(jsonText);
			const totalLength = 12 + 8 + jsonBytes.length + 8 + 124;
			const glb = new System.ArrayBuffer(totalLength);
			const view = new System.DataView(glb);
			view.setUint32(0, 0x46546c67, true);
			view.setUint32(4, 2, true);
			view.setUint32(8, totalLength, true);
			view.setUint32(12, jsonBytes.length, true);
			view.setUint32(16, 0x4e4f534a, true);
			new System.Uint8Array(glb, 20, jsonBytes.length).set(jsonBytes);
			view.setUint32(20 + jsonBytes.length, 124, true);
			view.setUint32(24 + jsonBytes.length, 0x004e4942, true);
			new System.Uint8Array(glb, 28 + jsonBytes.length, 124).set(new System.Uint8Array(binary));
			return glb;
		}
		const uvVertexShaderSource = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 12) in vec4 vertexUv;
uniform mat4 modelMatrix;
uniform mat4 viewProjectionMatrix;
out vec4 fragmentUv;
void main() {
	fragmentUv = vertexUv;
	gl_Position = viewProjectionMatrix * modelMatrix * vec4(vertexPosition, 1.0);
}`;
		const uvFragmentShaderSource = `#version 300 es
precision highp float;
in vec4 fragmentUv;
out vec4 outputColor;
void main() {
	outputColor = vec4(fragmentUv.z, fragmentUv.w, fragmentUv.x, 1.0);
}`;
		const uvRenderer = new SkinnedModelRenderer(gl, uvFragmentShaderSource, uvVertexShaderSource);
		function readQuadCenter(model) {
			gl.viewport(0, 0, width, height);
			gl.disable(gl.CULL_FACE);
			gl.disable(gl.DEPTH_TEST);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			uvRenderer.draw(model, identityElements, identityElements, 0, 0, 0);
			errors.push(gl.getError());
			const pixel = new System.Uint8Array(4);
			gl.readPixels(width / 2, height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
			return System.Array.from(pixel);
		}
		const secondUvModel = await SkinnedModel.loadFromBytes(gl, buildQuadGlb(true), uvRenderer);
		const firstUvOnlyModel = await SkinnedModel.loadFromBytes(gl, buildQuadGlb(false), uvRenderer);
		const secondUvColor = readQuadCenter(secondUvModel);
		const firstUvOnlyColor = readQuadCenter(firstUvOnlyModel);
		const secondUvDescription = secondUvModel.getDrawableList()[0].meshDescription;
		const uvLayout = SkinnedModel.readVertexLayout(uvRenderer.getShaderProgram());

		// FBX UV 레이어 둘. (삼각형 하나, 2 번 UV 는 IndexToDirect)
		const property = (value) => {
			return { value: value };
		};
		const leaf = (name, value) => {
			return { name: name, properties: [property(value)], children: [] };
		};
		const geometryNode = { name: "Geometry", properties: [], children: [
			leaf("Vertices", new System.Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0])),
			leaf("PolygonVertexIndex", new System.Int32Array([0, 1, -3])),
			{ name: "LayerElementUV", properties: [property(0)], children: [
				leaf("MappingInformationType", "ByPolygonVertex"),
				leaf("ReferenceInformationType", "Direct"),
				leaf("UV", new System.Float64Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6])),
			] },
			{ name: "LayerElementUV", properties: [property(1)], children: [
				leaf("MappingInformationType", "ByPolygonVertex"),
				leaf("ReferenceInformationType", "IndexToDirect"),
				leaf("UV", new System.Float64Array([0.7, 0.8, 0.9, 1.0])),
				leaf("UVIndex", new System.Int32Array([1, 0, 1])),
			] },
		] };
		const fbxGeometry = new FbxLoader().interpretSingleGeometry(geometryNode);
		const singleUvGeometry = new FbxLoader().interpretSingleGeometry({ name: "Geometry", properties: [], children: geometryNode.children.slice(0, 3) });

		return {
			errors: errors,
			standardLit: countLit(standardPixels),
			standardHash: await readHash(standardPixels),
			oldHash: await readHash(oldPixels),
			oldVsStandard: countDifferent(oldPixels, standardPixels),
			crossVsStandard: countDifferent(crossPixels, standardPixels),
			unplacedVsStandard: countDifferent(unplacedPixels, standardPixels),
			oldModelStandardVsStandard: countDifferent(oldModelStandardPixels, standardPixels),
			standardLayout: standardLayout,
			depthLayout: depthLayout,
			oldLayoutKey: oldLayout !== null ? oldLayout.key : null,
			unplacedLayoutKeyNames: unplacedLayout !== null ? unplacedLayout.attributeList.map((attribute) => attribute.name + (attribute.isInteger ? "i" : "")).join(",") : null,
			uvLayout: uvLayout,
			secondUvColor: secondUvColor,
			firstUvOnlyColor: firstUvOnlyColor,
			secondUvRead: secondUvDescription.secondTextureCoordinates ? System.Array.from(secondUvDescription.secondTextureCoordinates.slice(0, 2)) : null,
			fbxSecondUv: fbxGeometry.secondTextureCoordinates ? System.Array.from(fbxGeometry.secondTextureCoordinates).map((value) => System.Math.round(value * 10) / 10) : null,
			fbxFirstUv: System.Array.from(fbxGeometry.textureCoordinates).map((value) => System.Math.round(value * 10) / 10),
			fbxSingleSecondUv: singleUvGeometry.secondTextureCoordinates,
		};
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

System.console.log(JSON.stringify(result));
check(result.errors.every((error) => error === 0), "GL 오류 없음 (" + result.errors + ")");
check(result.standardLit > 1000, "여우가 그려짐 (" + result.standardLit + ")");
check(result.standardLayout === null && result.depthLayout === null, "엔진 본 패스와 깊이 프로그램은 표준 꼴");
check(result.oldLayoutKey === "vertexPosition=0,vertexNormal=1,vertexTextureCoordinate=2,vertexJoints=3i,vertexWeights=4", "옛 꼴 프로그램의 꼴 열쇠 (" + result.oldLayoutKey + ")");
check(result.unplacedLayoutKeyNames === "vertexPosition,vertexNormal,vertexTextureCoordinate,vertexJointsi,vertexWeights", "자리를 적지 않은 옛 꼴 프로그램도 이름으로 찾음 (" + result.unplacedLayoutKeyNames + ")");
check(result.oldVsStandard === 0, "옛 꼴 정점 셰이더 렌더러가 읽은 모형이 엔진 렌더러와 바이트까지 같음 (" + result.oldVsStandard + ")");
check(result.crossVsStandard === 0, "엔진 렌더러가 읽은 모형을 옛 꼴 렌더러로 그려도 같음 (" + result.crossVsStandard + ")");
check(result.unplacedVsStandard === 0, "자리를 적지 않은 옛 꼴 정점 셰이더도 같음 (" + result.unplacedVsStandard + ")");
check(result.oldModelStandardVsStandard === 0, "옛 꼴 렌더러가 읽은 모형을 엔진 렌더러로 그려도 같음 (" + result.oldModelStandardVsStandard + ")");
check(result.uvLayout === null, "vertexUv 를 12 에 둔 사용자 정점 셰이더는 표준 꼴");
check(System.Math.abs(result.secondUvColor[0] - 64) <= 1 && System.Math.abs(result.secondUvColor[1] - 191) <= 1 && System.Math.abs(result.secondUvColor[2] - 128) <= 1, "2 번 UV 가 vertexUv 의 zw 로 읽힘 (" + result.secondUvColor + ")");
check(result.firstUvOnlyColor[0] === 0 && result.firstUvOnlyColor[1] === 255 && System.Math.abs(result.firstUvOnlyColor[2] - 128) <= 1, "2 번 UV 가 없으면 zw 는 (0, 1) (" + result.firstUvOnlyColor + ")");
check(result.secondUvRead !== null && result.secondUvRead[0] === 0.25 && result.secondUvRead[1] === 0.75, "GLB TEXCOORD_1 을 secondTextureCoordinates 로 읽음 (평평한 노멀 풀기 뒤, " + result.secondUvRead + ")");
check(System.JSON.stringify(result.fbxSecondUv) === "[0.9,1,0.7,0.8,0.9,1]", "FBX 두 번째 UV 레이어 (" + result.fbxSecondUv + ")");
check(System.JSON.stringify(result.fbxFirstUv) === "[0.1,0.2,0.3,0.4,0.5,0.6]", "FBX 첫 UV 레이어는 그대로 (" + result.fbxFirstUv + ")");
check(result.fbxSingleSecondUv === null, "UV 레이어가 하나면 2 번 UV 는 null");
System.console.log("여우 화면 SHA-256: 엔진 렌더러 " + result.standardHash + ", 옛 꼴 정점 셰이더 " + result.oldHash);
System.console.log("skinnedvertexlayoutchrome 통과 (" + checkCount + " 건 확인)");

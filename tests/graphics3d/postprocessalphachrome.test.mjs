//==============================================================================
// 후처리의 알파 출력(PostProcessStack.setAlphaOutput) 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/postprocessalphachrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 96 x 96 판에 공(바깥선), 빛나는 상자, 납작한 판, 검은 상자를 그려 끈 것과 켠 것을 견준다. 러스트 판 시험(src/graphics3d/postprocessalphatests.rs)과 같은 장면, 같은 기준이다.
// - 꼴: 기본(블룸), 색 보정, FXAA 와 샤픈, 다단 블룸과 글레어, 화면 바깥선과 모서리 어둠과 FXAA, 후처리 뒤 그리기, 해상도 배율, LDR 과 색 표, 톤매핑 곡선과 선형 색 공간.
//   꼴마다 켰다 끈 뒤에도 끈 그림이 바이트까지 같고, 켠 그림은 물체 안의 알파가 255 이고 색이 끈 것과 같으며, 먼 구석은 알파와 색이 0 이다.
// - 가장자리: 한 색 판의 가장자리 화소를 알파로 나누면 판의 색이다(검은 테도 흰 테도 없다). 멀티샘플과 FXAA 둘 다, 검은 상자는 FXAA 가 알파를 고르게 푼다.
// - 색 보정(대비, 안개빛)을 켜도 빈 곳은 0 이고, 빛나는 상자 둘레의 빈 곳에는 알파 0 인 빛이 남는다.
// - 칠한 화면에 바로 내면 미리 곱한 알파로 얹혀 바탕이 비친다. 바탕 알파 1 은 끈 것과 같고, 0.5 는 바탕의 알파가 반이다.
// - RenderTarget.bakeImage 로 구운 그림의 빈 곳이 비친다. 두 엔진이 같은 값을 내는지는 정한 자리의 색을 표(PROBE_TABLE)와 견준다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
// 정한 자리의 켠 그림 색. (꼴마다 [구석, 공 가운데, 빛나는 상자 가운데, 빛나는 상자 둘레의 빈 곳, 판 가운데], 두 엔진이 같은 표)
const PROBE_TABLE = {
	"기본": [[0, 0, 0, 0], [229, 210, 157, 255], [194, 243, 250, 255], [38, 81, 83, 0], [211, 62, 39, 255]],
	"색 보정": [[0, 0, 0, 0], [216, 196, 150, 255], [182, 219, 219, 255], [0, 0, 0, 0], [199, 79, 61, 255]],
	"색 보정과 블룸과 가장자리 어둡게": [[0, 0, 0, 0], [215, 196, 150, 255], [174, 204, 203, 255], [17, 48, 46, 0], [189, 75, 58, 255]],
	"FXAA 와 샤픈": [[0, 0, 0, 0], [229, 210, 156, 255], [186, 242, 250, 255], [0, 0, 0, 0], [211, 62, 39, 255]],
	"다단 블룸과 글레어": [[0, 0, 0, 0], [236, 220, 173, 255], [218, 250, 254, 255], [48, 132, 175, 0], [212, 75, 64, 255]],
	"바깥선과 모서리 어둠과 FXAA": [[0, 0, 0, 0], [229, 210, 157, 255], [192, 243, 250, 255], [29, 67, 69, 0], [211, 62, 39, 255]],
	"후처리 뒤 그리기": [[0, 0, 0, 0], [248, 196, 130, 255], [194, 243, 250, 255], [38, 81, 83, 0], [211, 62, 39, 255]],
	"후처리 뒤 그리기와 FXAA": [[0, 0, 0, 0], [248, 196, 130, 255], [195, 243, 250, 255], [40, 88, 91, 0], [211, 62, 39, 255]],
	"해상도 배율": [[0, 0, 0, 0], [229, 210, 156, 255], [186, 242, 250, 255], [0, 0, 0, 0], [211, 62, 39, 255]],
	"LDR 과 색 표": [[0, 0, 0, 0], [174, 200, 213, 255], [227, 255, 195, 255], [0, 0, 0, 0], [108, 78, 157, 255]],
	"neutral 곡선과 색 표": [[0, 0, 0, 0], [163, 190, 202, 255], [223, 213, 190, 255], [49, 62, 34, 0], [90, 64, 147, 255]],
	"선형 색 공간과 hable": [[0, 0, 0, 0], [183, 155, 110, 255], [140, 214, 238, 255], [38, 66, 68, 0], [156, 57, 42, 255]],
};

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>postprocessalpha</title><body></body>");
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

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 와 꼴마다 정한 자리의 색을 돌려준다)
//==============================================================================
async function runPageTest() {
	const { Graphic, RenderTarget, PostProcessStack, ToneMapping, ColorSpace, ToonRenderer, ScreenOutline, DrawQueue3D, MeshBuilder, createSphereGeometry, createBoxGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
	const SIZE = 96;
	const resultList = [];
	const probeTable = {};
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const canvas = document.createElement("canvas");
	canvas.width = SIZE;
	canvas.height = SIZE;
	const graphic = new Graphic(canvas, false, false);
	const gl = graphic.getWebGL2RenderingContext();
	const camera = new Camera3D();
	camera.setOrthographic(3, 0.1, 20);
	camera.setAspectRatio(1);
	camera.lookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	const renderer = new ToonRenderer(gl);
	const linearRenderer = new ToonRenderer(gl, { colorSpace: ColorSpace.linear });
	const createMeshes = (meshRenderer) => {
		const createMesh = (geometry, color, options) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, Matrix4.createIdentity(), color, options);
			return meshRenderer.createMesh(builder.readArrays());
		};
		return {
			ball: createMesh(createSphereGeometry(0.6, 32, 20), "#f0c080", { hasOutline: true }),
			lamp: createMesh(createBoxGeometry(0.35, 0.35, 0.35), "#60c0ff", { hasOutline: false, glow: 2 }),
			plate: createMesh(createBoxGeometry(0.7, 0.7, 0.1), "#c04030", { hasOutline: false }),
			dark: createMesh(createBoxGeometry(0.5, 0.5, 0.1), "#000000", { hasOutline: false }),
		};
	};
	const meshes = createMeshes(renderer);
	const linearMeshes = createMeshes(linearRenderer);
	const readPlacement = (x, y, angle) => {
		const matrix = Matrix4.createTranslation(x, y, 0);
		matrix.rotateZ(angle);
		return matrix;
	};
	const output = new RenderTarget(gl, SIZE, SIZE, false);
	const screenOutline = new ScreenOutline(gl);

	// 한 꼴로 장면을 그려 출력 판의 화소를 읽는다. (아래 줄부터 RGBA, clearColor 로 비운 판에 낸다)
	const drawFrame = (postProcess, caseOptions, background = [0, 0, 0], clearColor = [0, 0, 0, 0]) => {
		const isLinear = postProcess.getColorSpace() === ColorSpace.linear;
		const frameRenderer = isLinear ? linearRenderer : renderer;
		const frameMeshes = isLinear ? linearMeshes : meshes;
		output.bind();
		gl.clearColor(clearColor[0], clearColor[1], clearColor[2], clearColor[3]);
		gl.clear(gl.COLOR_BUFFER_BIT);
		frameRenderer.setHdrOutput(postProcess.getUseFloatColor());
		screenOutline.setHdrOutput(postProcess.getUseFloatColor());
		const queue = new DrawQueue3D();
		queue.setPostProcess(postProcess);
		if (caseOptions.isScreenOutlineDrawn === true) {
			queue.setScreenOutline(screenOutline);
		}
		queue.addMesh(frameMeshes.ball, readPlacement(-0.6, -0.5, 0), { isDrawnAfterPostProcess: caseOptions.isBallAfterPostProcess === true });
		queue.addMesh(frameMeshes.lamp, readPlacement(0.75, 0.75, 0.35));
		queue.addMesh(frameMeshes.plate, readPlacement(0.7, -0.7, 0.35));
		queue.addMesh(frameMeshes.dark, readPlacement(-0.8, 0.9, 0.35));
		postProcess.begin(background);
		queue.draw(frameRenderer, camera);
		postProcess.end(output.getFramebuffer(), [0, 0, SIZE, SIZE]);
		output.bind();
		const pixels = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const readPixel = (pixels, x, y) => Array.from(pixels.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4));
	const readMaximumDifference = (first, second) => {
		let maximumDifference = 0;
		for (let index = 0; index < first.length; ++index) {
			maximumDifference = Math.max(maximumDifference, Math.abs(first[index] - second[index]));
		}
		return maximumDifference;
	};
	// 둘레 radius 안이 모두 덮인 화소에서 색 차이의 최댓값과 그 화소 수.
	const readInnerDifference = (alphaPixels, opaquePixels, radius) => {
		let maximumDifference = 0;
		let pixelCount = 0;
		for (let y = radius; y < SIZE - radius; ++y) {
			for (let x = radius; x < SIZE - radius; ++x) {
				let isInner = true;
				for (let offsetY = -radius; offsetY <= radius && isInner; ++offsetY) {
					for (let offsetX = -radius; offsetX <= radius && isInner; ++offsetX) {
						isInner = alphaPixels[((y + offsetY) * SIZE + x + offsetX) * 4 + 3] === 255;
					}
				}
				if (isInner) {
					++pixelCount;
					for (let channel = 0; channel < 4; ++channel) {
						const index = (y * SIZE + x) * 4 + channel;
						maximumDifference = Math.max(maximumDifference, Math.abs(alphaPixels[index] - opaquePixels[index]));
					}
				}
			}
		}
		return { maximumDifference, pixelCount };
	};
	// 판 둘레의 가장자리 화소를 알파로 나눈 색과 판 가운데 색의 차이. (8 비트 반올림이 나눗셈으로 커지는 몫 1.5 x 255 / 알파 를 뺀 것의 최댓값)
	const readEdgeError = (pixels) => {
		const inner = readPixel(pixels, 70, 25);
		let maximumError = 0;
		let edgeCount = 0;
		for (let y = 8; y < 44; ++y) {
			for (let x = 54; x < 88; ++x) {
				const pixel = readPixel(pixels, x, y);
				if (pixel[3] >= 16 && pixel[3] < 255) {
					++edgeCount;
					for (let channel = 0; channel < 3; ++channel) {
						maximumError = Math.max(maximumError, Math.abs(pixel[channel] * 255 / pixel[3] - inner[channel]) - 1.5 * 255 / pixel[3]);
					}
				}
			}
		}
		return { maximumError, edgeCount };
	};
	const createColorLookup = (postProcess) => {
		// 빨강과 파랑을 바꾸고 검정을 들어 올린 2 x 2 x 2 표.
		const data = new Float32Array(24);
		for (let index = 0; index < 8; ++index) {
			data[index * 3] = 0.1 + 0.9 * ((index >> 2) & 1);
			data[index * 3 + 1] = 0.1 + 0.9 * ((index >> 1) & 1);
			data[index * 3 + 2] = 0.1 + 0.9 * (index & 1);
		}
		return postProcess.createColorLookupTexture({ size: 2, data: data });
	};
	const applyGrade = (postProcess) => {
		postProcess.setExposure(1.3);
		postProcess.setColorGrade(1.2, 0.8, [1, 0.9, 0.8], 0.3, [0.2, 0.25, 0.35], 0.3);
		postProcess.setVignette(0.4);
	};

	// 꼴 목록. (isLightless 는 블룸을 꺼 빈 곳에 빛이 없는 것, innerRadius 는 안쪽 화소로 치는 둘레, hasFlatPlate 는 판이 한 색인 것)
	const caseList = [
		{ name: "기본", options: { sampleCount: 4 }, innerRadius: 1, apply: () => {} },
		{ name: "색 보정", options: { sampleCount: 4 }, innerRadius: 1, isLightless: true, apply: (postProcess) => {
			applyGrade(postProcess);
			postProcess.setVignette(0);
			postProcess.setBloom(false, 0, 0.9, 1.6);
		} },
		{ name: "색 보정과 블룸과 가장자리 어둡게", options: { sampleCount: 4 }, innerRadius: 1, apply: applyGrade },
		{ name: "FXAA 와 샤픈", options: {}, innerRadius: 5, isLightless: true, apply: (postProcess) => {
			postProcess.setFxaa(true, 0.5);
			postProcess.setBloom(false, 0, 0.9, 1.6);
		} },
		{ name: "다단 블룸과 글레어", options: { sampleCount: 4 }, innerRadius: 1, apply: (postProcess) => {
			postProcess.setBloomLevels(3, 0.8, 0.25);
			postProcess.setGlare({ isEnabled: true, strength: 1 });
		} },
		{ name: "바깥선과 모서리 어둠과 FXAA", options: { depthBits: 24 }, innerRadius: 5, isScreenOutlineDrawn: true, apply: (postProcess) => {
			postProcess.setAmbientOcclusion(true, 0.8, 0.5, 0.5);
			postProcess.setFxaa(true, 0);
		} },
		{ name: "후처리 뒤 그리기", options: { sampleCount: 4 }, innerRadius: 1, isBallAfterPostProcess: true, apply: () => {} },
		{ name: "후처리 뒤 그리기와 FXAA", options: {}, innerRadius: 5, isBallAfterPostProcess: true, apply: (postProcess) => {
			postProcess.setFxaa(true, 0);
		} },
		{ name: "해상도 배율", options: { sampleCount: 4 }, innerRadius: 2, isLightless: true, apply: (postProcess) => {
			postProcess.setResolutionScale(0.5);
			postProcess.setBloom(false, 0, 0.9, 1.6);
		} },
		{ name: "LDR 과 색 표", options: { sampleCount: 4, useFloatColor: false }, innerRadius: 1, isLightless: true, apply: (postProcess) => {
			postProcess.setColorLookup(createColorLookup(postProcess), 0.7);
			postProcess.setBloom(false, 0, 0.9, 1.6);
		} },
		{ name: "neutral 곡선과 색 표", options: { sampleCount: 4 }, innerRadius: 1, apply: (postProcess) => {
			postProcess.setToneMapping(ToneMapping.neutral);
			postProcess.setColorLookup(createColorLookup(postProcess), 0.7);
		} },
		{ name: "선형 색 공간과 hable", options: { sampleCount: 4, colorSpace: ColorSpace.linear }, innerRadius: 1, apply: (postProcess) => {
			postProcess.setToneMapping(ToneMapping.hable);
		} },
	];
	for (const caseOptions of caseList) {
		const caseName = caseOptions.name + ": ";
		const postProcess = new PostProcessStack(gl, SIZE, SIZE, caseOptions.options);
		caseOptions.apply(postProcess);
		check(postProcess.isAlphaOutputEnabled() === false && postProcess.getBackgroundAlpha() === 0, caseName + "처음은 꺼짐");
		const opaquePixels = drawFrame(postProcess, caseOptions);
		let isOpaque = true;
		for (let index = 3; index < opaquePixels.length; index += 4) {
			isOpaque = isOpaque && opaquePixels[index] === 255;
		}
		check(isOpaque, caseName + "끄면 알파가 모두 255");
		postProcess.setAlphaOutput(true);
		const alphaPixels = drawFrame(postProcess, caseOptions);
		check(gl.isEnabled(gl.BLEND) === false, caseName + "끝나면 섞기가 꺼져 있음");
		const corner = readPixel(alphaPixels, 1, 1);
		check(corner.join() === "0,0,0,0", caseName + "먼 구석은 알파와 색이 0 (" + corner + ")");
		const inner = readInnerDifference(alphaPixels, opaquePixels, caseOptions.innerRadius);
		check(inner.pixelCount > 200 && inner.maximumDifference === 0, caseName + "물체 안은 끈 것과 같은 색 (화소 " + inner.pixelCount + ", 차이 " + inner.maximumDifference + ")");
		for (const [x, y] of [[29, 32], [72, 72], [70, 25], [22, 77]]) {
			check(readPixel(alphaPixels, x, y)[3] === 255, caseName + "물체 안의 알파 255 (" + x + ", " + y + ")");
		}
		if (caseOptions.isLightless === true) {
			let isEmptyBlack = true;
			let isPremultiplied = true;
			let emptyCount = 0;
			for (let index = 0; index < alphaPixels.length; index += 4) {
				const brightest = Math.max(alphaPixels[index], alphaPixels[index + 1], alphaPixels[index + 2]);
				// 빛나는 상자는 밝기가 1 을 넘어 가장자리에도 빛이 남으므로 뺀다. (소프트웨어 렌더러는 상자 옆 화소 하나에 1 이 남는다)
				const isLamp = (index >> 2) % SIZE > 56 && (index >> 2) / SIZE > 56;
				if (alphaPixels[index + 3] === 0) {
					++emptyCount;
					isEmptyBlack = isEmptyBlack && brightest <= (isLamp ? 1 : 0);
				}
				isPremultiplied = isPremultiplied && (isLamp || brightest <= alphaPixels[index + 3] + 1);
			}
			check(emptyCount > 4000 && isEmptyBlack, caseName + "빛이 없으면 빈 곳은 색도 0 (" + emptyCount + ")");
			check(isPremultiplied, caseName + "색이 알파를 넘지 않음");
			const edge = readEdgeError(alphaPixels);
			check(edge.edgeCount > 40 && edge.maximumError <= 1, caseName + "가장자리를 알파로 나누면 판의 색 (화소 " + edge.edgeCount + ", 넘는 차이 " + edge.maximumError.toFixed(2) + ")");
		}
		else {
			const halo = readPixel(alphaPixels, 72, 82);
			check(halo[3] === 0 && Math.max(halo[0], halo[1], halo[2]) > 0, caseName + "빛나는 상자 둘레의 빈 곳에 알파 0 인 빛 (" + halo + ")");
		}
		probeTable[caseOptions.name] = [[1, 1], [29, 32], [72, 72], [72, 82], [70, 25]].map(([x, y]) => readPixel(alphaPixels, x, y));

		// 칠한 화면에 바로 내기. (미리 곱한 알파로 얹은 것과 같다)
		const overPixels = drawFrame(postProcess, caseOptions, [0, 0, 0], [64 / 255, 96 / 255, 128 / 255, 1]);
		let overError = 0;
		for (let index = 0; index < overPixels.length; ++index) {
			const channel = index & 3;
			const background = channel === 3 ? 255 : [64, 96, 128][channel];
			const expected = Math.min(255, alphaPixels[index] + background * (1 - alphaPixels[index - channel + 3] / 255));
			overError = Math.max(overError, Math.abs(overPixels[index] - expected));
		}
		check(overError <= 1.5, caseName + "칠한 화면에 얹으면 바탕이 비침 (차이 " + overError.toFixed(2) + ")");

		// 바탕 알파와 다시 끄기.
		postProcess.setAlphaOutput(true, 1);
		check(postProcess.getBackgroundAlpha() === 1, caseName + "바탕 알파 1");
		const solidPixels = drawFrame(postProcess, caseOptions, [0.1, 0.2, 0.3]);
		postProcess.setAlphaOutput(false);
		const backgroundPixels = drawFrame(postProcess, caseOptions, [0.1, 0.2, 0.3]);
		check(readMaximumDifference(solidPixels, backgroundPixels) === 0 || (caseOptions.options.sampleCount !== 4 && readMaximumDifference(solidPixels, backgroundPixels) <= 1), caseName + "바탕 알파 1 은 끈 것과 같음 (차이 " + readMaximumDifference(solidPixels, backgroundPixels) + ")");
		check(readMaximumDifference(drawFrame(postProcess, caseOptions), opaquePixels) === 0, caseName + "다시 끄면 처음 끈 그림과 바이트까지 같음");
		postProcess.destroy();
	}

	// 바탕 알파 0.5. (바탕 색을 톤매핑한 뒤 알파를 곱한다)
	{
		const postProcess = new PostProcessStack(gl, SIZE, SIZE, { sampleCount: 4 });
		const opaqueCorner = readPixel(drawFrame(postProcess, {}, [0.1, 0.2, 0.3]), 1, 1);
		postProcess.setAlphaOutput(true, 0.5);
		const halfCorner = readPixel(drawFrame(postProcess, {}, [0.1, 0.2, 0.3]), 1, 1);
		check(halfCorner[3] === 128 && [0, 1, 2].every((channel) => Math.abs(halfCorner[channel] - opaqueCorner[channel] * 0.5) <= 1), "바탕 알파 0.5 (" + halfCorner + ", 끈 것 " + opaqueCorner + ")");
		postProcess.setAlphaOutput(true, 7);
		check(postProcess.getBackgroundAlpha() === 1, "바탕 알파는 0 ~ 1 로 자름");
		postProcess.destroy();
	}

	// 검은 상자의 윤곽. (멀티샘플 없이 FXAA 만, 색이 검어도 알파의 계단이 풀린다)
	{
		const readPartialCount = (isFxaaEnabled) => {
			const postProcess = new PostProcessStack(gl, SIZE, SIZE, {});
			postProcess.setBloom(false, 0, 0.9, 1.6);
			postProcess.setFxaa(isFxaaEnabled, 0);
			postProcess.setAlphaOutput(true);
			const pixels = drawFrame(postProcess, {});
			postProcess.destroy();
			let partialCount = 0;
			for (let y = 64; y < 92; ++y) {
				for (let x = 8; x < 38; ++x) {
					const alpha = readPixel(pixels, x, y)[3];
					partialCount += alpha > 0 && alpha < 255 ? 1 : 0;
				}
			}
			return partialCount;
		};
		const plainCount = readPartialCount(false);
		const fxaaCount = readPartialCount(true);
		check(plainCount === 0 && fxaaCount > 20, "검은 윤곽의 알파도 FXAA 가 품 (" + plainCount + " → " + fxaaCount + ")");
	}

	// 구운 그림. (빈 곳이 비친다, 끄면 비치지 않는다)
	{
		const postProcess = new PostProcessStack(gl, SIZE, SIZE, { sampleCount: 4 });
		postProcess.setBloom(false, 0, 0.9, 1.6);
		const bake = () => {
			const image = RenderTarget.bakeImage(graphic, SIZE, SIZE, () => {
				const outputFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
				renderer.setHdrOutput(postProcess.getUseFloatColor());
				postProcess.begin([0, 0, 0]);
				renderer.beginFrameWithCamera(camera);
				renderer.drawMesh(meshes.plate, Matrix4.createIdentity());
				renderer.endFrame();
				postProcess.end(outputFramebuffer, [0, 0, SIZE, SIZE]);
			});
			const context = image.getContext("2d");
			return [Array.from(context.getImageData(2, 2, 1, 1).data), Array.from(context.getImageData(48, 48, 1, 1).data)];
		};
		const opaqueImage = bake();
		postProcess.setAlphaOutput(true);
		const alphaImage = bake();
		check(opaqueImage[0].join() === "0,0,0,255", "끄고 구우면 빈 곳이 검정 (" + opaqueImage[0] + ")");
		check(alphaImage[0].join() === "0,0,0,0", "켜고 구우면 빈 곳이 비침 (" + alphaImage[0] + ")");
		check(alphaImage[1][3] === 255 && alphaImage[1].join() === opaqueImage[1].join(), "구운 물체 색이 같음 (" + alphaImage[1] + ", " + opaqueImage[1] + ")");
		postProcess.destroy();
	}
	const errorCode = gl.getError();
	check(errorCode === gl.NO_ERROR, "GL 오류가 없다 (" + errorCode + ")");
	return { resultList, probeTable };
}

const browser = await launchBrowser(puppeteer, { executablePath, headless: true, protocolTimeout: 540000, timeout: 180000 });
let result = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => console.log("페이지 오류: " + error.message));
	page.on("console", (message) => {
		if (message.type() === "error" || message.type() === "warn") {
			console.log("콘솔: " + message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/", { timeout: 180000 });
	result = await page.evaluate(runPageTest);
}
finally {
	await browser.close();
	server.close();
}
for (const failure of result.resultList.filter((entry) => !entry.isPassed)) {
	console.log("  실패: " + failure.message);
}
if (process.argv.includes("--print")) {
	for (const [name, colorList] of Object.entries(result.probeTable)) {
		console.log("\t" + JSON.stringify(name) + ": " + JSON.stringify(colorList) + ",");
	}
}
for (const entry of result.resultList) {
	check(entry.isPassed, entry.message);
}
for (const [name, colorList] of Object.entries(result.probeTable)) {
	const expectedList = PROBE_TABLE[name];
	const isNear = expectedList !== undefined && colorList.every((color, index) => color.every((value, channel) => Math.abs(value - expectedList[index][channel]) <= 2));
	check(isNear, name + ": 정한 자리의 색 " + JSON.stringify(colorList) + " (기대 " + JSON.stringify(expectedList) + ")");
}
finish("후처리 알파 출력 크롬 시험");

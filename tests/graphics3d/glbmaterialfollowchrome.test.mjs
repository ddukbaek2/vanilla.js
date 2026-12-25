//==============================================================================
// 정적 GLB 읽기가 glTF 재질의 면과 알파와 꼭짓점 색을 따르는지(readGlbArrays 의 isMaterialFollowed, 재질 범위의 drawOptions)와 그리기 꼴 cullMode, isAlphaIgnored 의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/glbmaterialfollowchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 판 열여섯이 든 모형(testdata/skinnedmaterial.glb, buildskinnedmaterialglb.mjs)을 160 x 160 화면에 두 길로 그려 화소를 견준다. (직교, 월드 1 이 40 화소, 판은 32 x 32 화소)
//   정적 길은 readGlbArrays 의 재질 범위마다 drawOptions 를 그대로 툰으로, 스킨 모형 길은 addSkinnedModel 의 파일 재질(LitMaterial)로 그린다. 바탕빛 1 에서는 두 셰이딩 모두 바탕색 그대로다.
// - 툰의 꼭짓점 색은 Lit 과 둘이 다르다. 알파를 읽지 않고(ColorMask, ColorBlend), 꼭짓점마다 색이 다르면 사이를 sRGB 로 잇는다(ColorOpaque, ColorFlat, Lit 은 선형). 그 판 넷의 색은 툰 재질로 그린 스킨 모형과 견준다.
// - 문턱으로 남긴 화소가 판에 적는 알파는 견주지 않는다. (정적 길은 텍스처의 알파, 스킨 모형은 거기에 바탕색의 알파를 곱한 값)
// - 해를 켠 툰끼리의 화소, 투명한 판의 알파, 해 그림자, 선의 판, 바깥선 껍데기, 미리 짓기, 그림자 다시 그리기도 본다.
// - GL 오류가 없다. 끝에 찍는 줄은 러스트 판 tests/glbmaterialfollow.rs 와 같은 값이다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".glb": "model/gltf-binary" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>glbmaterialfollow</title><body></body>");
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

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");

//==============================================================================
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 와 찍을 값을 돌려준다)
//==============================================================================
async function runPageTest() {
	const { ToonRenderer, DrawQueue3D, ScreenOutline, RenderTarget, MeshBuilder, LitMaterial, ToonMaterial, ToonBlendMode, CullMode, ShadowMap, ShadowFilter, SkinnedModel, createBoxGeometry, readGlbArrays, readGlbNodeArrays, readGlbImages, decodeGlbImage, writeSkinPose, ToonVertexColorUsage, Matrix4, Vector3 } = await import("/import.js");
	const SIZE = 160;
	const CELL = 40;
	const PLATE = 32;
	const FULL = PLATE * PLATE;
	const HALF = FULL / 2;
	const NAME_LIST = ["Opaque", "Mask", "MaskFactor", "MaskAll", "MaskZero", "Blend", "DoubleBack", "SingleBack", "MirrorNode", "ColorOpaque", "ColorMask", "ColorShort", "NoMaterial", "ColorBlend", "ColorFlat", "MirrorSkin"];
	const VERTEX_ALPHA_LIST = ["ColorMask", "ColorBlend"]; // 꼭짓점 색의 알파를 쓰는 판. (툰은 읽지 않는다)
	const TOON_COLOR_LIST = [...VERTEX_ALPHA_LIST, "ColorOpaque", "ColorFlat"]; // 색을 툰끼리만 견줄 판.
	const resultList = [];
	const lineList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const createContext = () => {
		const canvas = document.createElement("canvas");
		canvas.width = SIZE;
		canvas.height = SIZE;
		return canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
	};
	const gl = createContext();
	const identity = Matrix4.createIdentity();
	const renderer = new ToonRenderer(gl);
	renderer.setAsyncProgramBuild(false);
	const arrayBuffer = await (await fetch("/tests/graphics3d/testdata/skinnedmaterial.glb")).arrayBuffer();
	const model = await SkinnedModel.loadFromBytes(gl, arrayBuffer);
	model.update(0);
	const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 10), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	const projectionMatrix = Matrix4.createOrthographic(-2, 2, -2, 2, 0.1, 20);
	const setAmbientLight = () => renderer.setLight([0, 0, -1], [0, 0, 0], [1, 1, 1], [1, 1, 1]);
	const setSunLight = () => renderer.setLight([0.3, -0.2, -1], [0.9, 0.8, 0.7], [0.3, 0.3, 0.4], [0.2, 0.15, 0.1]);
	const readPixels = () => {
		const pixels = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const clearFrame = (framebuffer = null, alpha = 1) => {
		gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
		gl.viewport(0, 0, SIZE, SIZE);
		gl.clearColor(0, 0, 0, alpha);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
	};
	const drawQueue = (fillQueue, framebuffer = null, alpha = 1, targetRenderer = renderer) => {
		const queue = new DrawQueue3D();
		fillQueue(queue);
		clearFrame(framebuffer, alpha);
		queue.drawWithMatrices(targetRenderer, viewMatrix, projectionMatrix);
		return readPixels();
	};
	const readPlatePixel = (pixels, plateIndex, column, row) => {
		const x = (plateIndex % 4) * CELL + (CELL - PLATE) / 2 + column;
		const y = (3 - Math.floor(plateIndex / 4)) * CELL + (CELL - PLATE) / 2 + row;
		return Array.from(pixels.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4));
	};
	const countPlate = (pixels, plateIndex, accept) => {
		let count = 0;
		for (let row = 0; row < PLATE; ++row) {
			for (let column = 0; column < PLATE; ++column) {
				count += accept(readPlatePixel(pixels, plateIndex, column, row)) ? 1 : 0;
			}
		}
		return count;
	};
	const isCovered = (pixel) => pixel[0] + pixel[1] + pixel[2] > 0;
	// 칸(40 x 40) 하나에서 두 화면의 가장 큰 채널 차이.
	const readCellDifference = (pixels, otherPixels, plateIndex, channelCount) => {
		let difference = 0;
		for (let row = 0; row < CELL; ++row) {
			for (let column = 0; column < CELL; ++column) {
				const offset = (((3 - Math.floor(plateIndex / 4)) * CELL + row) * SIZE + (plateIndex % 4) * CELL + column) * 4;
				for (let channel = 0; channel < channelCount; ++channel) {
					difference = Math.max(difference, Math.abs(pixels[offset + channel] - otherPixels[offset + channel]));
				}
			}
		}
		return difference;
	};
	const readDifferenceList = (pixels, otherPixels, channelCount = 4) => NAME_LIST.map((name, plateIndex) => readCellDifference(pixels, otherPixels, plateIndex, channelCount));

	// 정적 길. (재질 범위마다 drawOptions 에 바탕 텍스처만 더한다, 뼈대에 딸린 판은 자세의 관절 행렬과 뒤집힘도)
	const arrays = readGlbArrays(arrayBuffer, null, renderer.getColorSpace(), { isMaterialFollowed: true });
	const textureList = await Promise.all(readGlbImages(arrayBuffer).map(async (image) => renderer.createTexture(await decodeGlbImage(image))));
	const mesh = renderer.createMesh(arrays);
	const jointMatrices = new Float32Array(arrays.skeleton.joints.length * 16);
	writeSkinPose(arrays.skeleton, "", 0, jointMatrices);
	const createStaticOptionsList = (rangeList, textures) => rangeList.map((materialRange) => {
		const options = { ...materialRange.drawOptions };
		if (materialRange.baseColorImage >= 0) {
			options.baseColorTexture = textures[materialRange.baseColorImage];
		}
		if (materialRange.nodeName === "MirrorSkin") {
			Object.assign(options, { jointMatrices: jointMatrices, isMirrored: true });
		}
		return options;
	});
	const staticOptionsList = createStaticOptionsList(arrays.materialRanges, textureList);
	const addStaticModel = (queue, extraOptions = {}) => staticOptionsList.forEach((options) => queue.addMesh(mesh, identity, { ...options, ...extraOptions }));
	// 스킨 모형을 같은 꼴의 툰으로. (바탕색은 틴트, 꼭짓점 색은 모형의 것)
	const encode = (value) => Math.pow(value, 1 / 2.2);
	const toonMaterial = new ToonMaterial({ name: "toon" });
	const skinnedToonOptionsList = arrays.materialRanges.map((materialRange, rangeIndex) => {
		const { indexStart, indexCount, jointMatrices: staticJointMatrices, isMirrored, ...options } = staticOptionsList[rangeIndex];
		return { drawable: rangeIndex, options: { ...options, material: toonMaterial, tintColor: [...materialRange.baseColorFactor.slice(0, 3).map(encode), 1] } };
	});

	// 1. 읽은 그리기 꼴.
	{
		const readOptions = (name) => arrays.materialRanges[NAME_LIST.indexOf(name)].drawOptions;
		check(arrays.materialRanges.length === 16 && arrays.materialRanges.every((materialRange, index) => materialRange.nodeName === NAME_LIST[index] && materialRange.drawOptions.indexStart === materialRange.indexStart && materialRange.drawOptions.indexCount === materialRange.indexCount && materialRange.drawOptions.hasOutline === false), "재질 범위마다 그 자리의 drawOptions");
		const { indexStart, indexCount, ...opaqueOptions } = readOptions("Opaque");
		check(JSON.stringify(opaqueOptions) === JSON.stringify({ hasOutline: false, cullMode: CullMode.back, isAlphaIgnored: true }), "OPAQUE 의 꼴 " + JSON.stringify(opaqueOptions));
		check(readOptions("Mask").alphaCutoff === 0.5 && Math.abs(readOptions("MaskFactor").alphaCutoff - 0.6) < 1e-9 && readOptions("MaskAll").alphaCutoff > 1 && readOptions("MaskZero").alphaCutoff === undefined && readOptions("MaskZero").isAlphaIgnored === true, "MASK 의 문턱 (바탕색의 알파로 나눈 값)");
		check(readOptions("Blend").alpha === 0.5 && readOptions("Blend").blendMode === ToonBlendMode.premultiplied && readOptions("ColorBlend").alpha === undefined && readOptions("ColorBlend").blendMode === ToonBlendMode.premultiplied, "BLEND 의 불투명도와 섞는 방식");
		check(readOptions("DoubleBack").cullMode === CullMode.off && readOptions("SingleBack").cullMode === CullMode.back && readOptions("NoMaterial").cullMode === CullMode.back, "면 버리기");
		// 켜지 않으면 전과 같은 배열이다. (drawOptions 가 없고 꼭짓점 색을 곱하지 않으며 감기도 그대로)
		const plainArrays = readGlbArrays(arrayBuffer);
		const offArrays = readGlbArrays(arrayBuffer, null, renderer.getColorSpace(), { isMaterialFollowed: false });
		const isSameArray = (values, otherValues) => values.length === otherValues.length && values.every((value, index) => value === otherValues[index]);
		check(plainArrays.materialRanges.every((materialRange) => !("drawOptions" in materialRange)) && isSameArray(plainArrays.vertexData, offArrays.vertexData) && isSameArray(plainArrays.indexData, offArrays.indexData), "켜지 않은 읽기는 그대로");
		const colorArrays = readGlbArrays(arrayBuffer, null, renderer.getColorSpace(), { vertexColorUsage: ToonVertexColorUsage.baseColor });
		const changedIndexCount = colorArrays.indexData.filter((value, index) => value !== arrays.indexData[index]).length;
		check(isSameArray(colorArrays.vertexData, arrays.vertexData) && !isSameArray(plainArrays.vertexData, arrays.vertexData) && changedIndexCount === 4, `꼭짓점은 vertexColorUsage baseColor 와 같고 뒤집힌 노드 하나의 감기만 다름 (${changedIndexCount})`);
		const nodeArrays = readGlbNodeArrays(arrayBuffer, null, renderer.getColorSpace(), { isMaterialFollowed: true });
		check(nodeArrays.DoubleBack.materialRanges[0].drawOptions.cullMode === CullMode.off && nodeArrays.DoubleBack.materialRanges[0].drawOptions.indexStart === 0 && nodeArrays.Blend.materialRanges[0].drawOptions.alpha === 0.5, "노드마다 읽은 배열에도 drawOptions");
		const combinedArrays = MeshBuilder.combine([{ arrays: arrays, offset: [0, 0, 0] }, { arrays: arrays, offset: [5, 0, 0] }]);
		check(combinedArrays.materialRanges.length === 32 && combinedArrays.materialRanges.every((materialRange) => materialRange.drawOptions.indexStart === materialRange.indexStart) && arrays.materialRanges[1].drawOptions.indexStart === 6, "이은 배열의 drawOptions 는 옮긴 자리를 가리킴");
	}

	// 2. 바탕빛 1 에서 파일 재질로 그린 스킨 모형과 같은 화소. (꼭짓점 색의 알파를 쓰는 판 둘은 툰 재질의 스킨 모형과)
	setAmbientLight();
	const staticPixels = drawQueue((queue) => addStaticModel(queue));
	const skinnedPixels = drawQueue((queue) => queue.addSkinnedModel(model, identity));
	const skinnedToonPixels = drawQueue((queue) => queue.addSkinnedModel(model, identity, {}, skinnedToonOptionsList));
	const coveredCountList = NAME_LIST.map((name, plateIndex) => countPlate(staticPixels, plateIndex, isCovered));
	const expectedCountList = [FULL, HALF, HALF, 0, FULL, FULL, FULL, 0, FULL, FULL, FULL, FULL, 0, FULL, FULL, FULL];
	const bodyDifferenceList = readDifferenceList(staticPixels, skinnedPixels, 3);
	const toonDifferenceList = readDifferenceList(staticPixels, skinnedToonPixels);
	lineList.push("덮은 화소: " + NAME_LIST.map((name, plateIndex) => name + " " + coveredCountList[plateIndex]).join(", "));
	lineList.push("파일 재질의 스킨 모형과 차이: " + bodyDifferenceList.join(", "));
	lineList.push("툰 재질의 스킨 모형과 차이: " + toonDifferenceList.join(", "));
	NAME_LIST.forEach((name, plateIndex) => {
		check(coveredCountList[plateIndex] === expectedCountList[plateIndex], `${name}: 덮은 화소 ${coveredCountList[plateIndex]} (바란 것 ${expectedCountList[plateIndex]})`);
		check(toonDifferenceList[plateIndex] <= 1, `${name}: 툰 재질의 스킨 모형과 같은 화소 (${toonDifferenceList[plateIndex]})`);
		if (!TOON_COLOR_LIST.includes(name)) {
			check(bodyDifferenceList[plateIndex] <= 1, `${name}: 파일 재질의 스킨 모형과 같은 화소 (${bodyDifferenceList[plateIndex]})`);
		}
	});
	// 렌더러를 바로 불러도 같다.
	clearFrame();
	renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
	staticOptionsList.forEach((options) => renderer.drawMesh(mesh, identity, options));
	renderer.endFrame();
	const directPixels = readPixels();
	check(readDifferenceList(directPixels, staticPixels).every((difference) => difference === 0), "ToonRenderer.drawMesh 로 바로 그려도 같은 화소");

	// 3. 해를 켠 툰끼리. (뒷면의 노멀을 뒤집어 앞면과 같은 빛을 받는다)
	setSunLight();
	const sunPixels = drawQueue((queue) => addStaticModel(queue));
	const sunDifferenceList = readDifferenceList(sunPixels, drawQueue((queue) => queue.addSkinnedModel(model, identity, {}, skinnedToonOptionsList)));
	const sunColorList = ["Opaque", "DoubleBack", "MirrorNode", "MirrorSkin"].map((name) => readPlatePixel(sunPixels, NAME_LIST.indexOf(name), 16, 16).slice(0, 3));
	lineList.push("해를 켠 툰끼리 차이: " + sunDifferenceList.join(", "));
	lineList.push("해를 켠 색: " + sunColorList.map((color) => color.join("/")).join(", "));
	check(sunDifferenceList.every((difference) => difference <= 1), `해를 켜도 툰 재질의 스킨 모형과 같은 화소 (${sunDifferenceList})`);
	check(isCovered(sunColorList[0]) && sunColorList.every((color) => color.every((value, channel) => Math.abs(value - sunColorList[0][channel]) <= 1)), `뒷면과 뒤집은 판이 앞면과 같은 빛을 받음 (${JSON.stringify(sunColorList)})`);
	setAmbientLight();

	// 4. 투명한 판의 알파. (OPAQUE 는 텍스처의 알파와 상관없이 1)
	{
		const output = new RenderTarget(gl, SIZE, SIZE, false);
		const targetPixels = drawQueue((queue) => addStaticModel(queue), output.getFramebuffer(), 0);
		const targetDifferenceList = readDifferenceList(targetPixels, drawQueue((queue) => queue.addSkinnedModel(model, identity), output.getFramebuffer(), 0));
		const readTexturePixels = drawQueue((queue) => addStaticModel(queue, { isAlphaIgnored: false }), output.getFramebuffer(), 0);
		const ignoredCount = countPlate(targetPixels, 0, (pixel) => pixel[3] === 255);
		const readCount = countPlate(readTexturePixels, 0, (pixel) => pixel[3] === 255);
		const fadedPixels = drawQueue((queue) => addStaticModel(queue, { alpha: 0.5 }), output.getFramebuffer(), 0);
		const fadedCount = countPlate(fadedPixels, 0, (pixel) => Math.abs(pixel[3] - 128) <= 1);
		lineList.push(`투명한 판의 차이: ${targetDifferenceList.join(", ")}, 알파 1 화소 ${ignoredCount} / 텍스처의 알파를 읽으면 ${readCount}, 흐린 화소 ${fadedCount}`);
		NAME_LIST.forEach((name, plateIndex) => {
			if (!TOON_COLOR_LIST.includes(name) && name !== "MaskFactor") {
				check(targetDifferenceList[plateIndex] <= 1, `${name}: 투명한 판에서도 같은 화소 (${targetDifferenceList[plateIndex]})`);
			}
		});
		check(ignoredCount === FULL && readCount === HALF && fadedCount === FULL, `isAlphaIgnored (${ignoredCount}, ${readCount}, ${fadedCount})`);
		output.destroy();
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}

	// 5. 해 그림자와 선의 판.
	{
		const shadowMap = new ShadowMap(gl, 640);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, 0, -1), 2, 5, 20);
		renderer.setShadowFilter(ShadowFilter.hard);
		const wallBuilder = new MeshBuilder();
		wallBuilder.addPart(createBoxGeometry(8, 8, 0.1), Matrix4.createTranslation(0, 0, -1), "#ffffff", { hasOutline: false });
		const wallMesh = renderer.createMesh(wallBuilder.readArrays());
		renderer.setLight([0, 0, -1], [1, 1, 1], [0, 0, 0], [0, 0, 0]);
		const drawWall = (fillQueue) => {
			const casterQueue = new DrawQueue3D();
			fillQueue(casterQueue);
			casterQueue.drawShadows(renderer, shadowMap);
			renderer.setShadow(shadowMap, 1);
			const pixels = drawQueue((queue) => queue.addMesh(wallMesh, identity, { material: new LitMaterial({}) }));
			renderer.setShadow(null, 0);
			return pixels;
		};
		const staticWallPixels = drawWall((queue) => addStaticModel(queue));
		const wallDifferenceList = readDifferenceList(staticWallPixels, drawWall((queue) => queue.addSkinnedModel(model, identity)));
		const shadowCountList = NAME_LIST.map((name, plateIndex) => countPlate(staticWallPixels, plateIndex, (pixel) => !isCovered(pixel)));
		lineList.push("그림자가 진 화소: " + shadowCountList.join(", "));
		lineList.push("그림자 화면의 차이: " + wallDifferenceList.join(", "));
		NAME_LIST.forEach((name, plateIndex) => {
			const expectedCount = name === "Blend" || name === "ColorBlend" ? 0 : expectedCountList[plateIndex];
			check(shadowCountList[plateIndex] === expectedCount, `${name}: 그림자가 진 화소 ${shadowCountList[plateIndex]} (바란 것 ${expectedCount})`);
			if (!VERTEX_ALPHA_LIST.includes(name)) {
				check(wallDifferenceList[plateIndex] === 0, `${name}: 스킨 모형의 그림자와 같음 (${wallDifferenceList[plateIndex]})`);
			}
		});
		// 남겨 둔 항목의 cullMode 만 바꿔도 그림자를 다시 그린다. (움직이지 않는 드리우개로 굳은 뒤)
		const backOptions = staticOptionsList[NAME_LIST.indexOf("SingleBack")];
		const cacheQueue = new DrawQueue3D();
		const cacheItem = cacheQueue.createItem(mesh, identity, backOptions);
		const drawCachedWall = () => {
			cacheQueue.clear();
			cacheQueue.addItem(cacheItem);
			cacheQueue.drawShadows(renderer, shadowMap);
			renderer.setShadow(shadowMap, 1);
			const pixels = drawQueue((queue) => queue.addMesh(wallMesh, identity, { material: new LitMaterial({}) }));
			renderer.setShadow(null, 0);
			return countPlate(pixels, NAME_LIST.indexOf("SingleBack"), (pixel) => !isCovered(pixel));
		};
		let cachedCount = 0;
		for (let frameIndex = 0; frameIndex < 40; ++frameIndex) {
			cachedCount = drawCachedWall();
		}
		cacheItem.setOptions({ ...backOptions, cullMode: CullMode.off });
		const changedCount = drawCachedWall();
		lineList.push(`cullMode 를 바꾼 그림자: ${cachedCount} 에서 ${changedCount}`);
		check(cachedCount === 0 && changedCount === FULL, `cullMode 를 바꾸면 그림자를 다시 그림 (${cachedCount}, ${changedCount})`);
		// 항목은 그대로 두고 재질의 면 버리기만 바꿔도 다시 그린다.
		for (const material of [new ToonMaterial({ name: "cull" }), new LitMaterial({})]) {
			const materialOptions = { ...backOptions, material: material };
			delete materialOptions.cullMode;
			cacheItem.setOptions(materialOptions);
			let materialCount = 0;
			for (let frameIndex = 0; frameIndex < 40; ++frameIndex) {
				materialCount = drawCachedWall();
			}
			material.setCullMode(CullMode.off);
			const materialChangedCount = drawCachedWall();
			check(materialCount === 0 && materialChangedCount === FULL, `재질의 면 버리기를 바꾸면 그림자를 다시 그림 (${materialCount}, ${materialChangedCount})`);
		}
		renderer.setShadowFilter(ShadowFilter.pcf3x3);
		setAmbientLight();
		const readLinePixels = (fillQueue) => {
			const outline = new ScreenOutline(gl);
			outline.setWidth(0);
			outline.setCrease(60, 0, 0);
			drawQueue((queue) => {
				queue.setScreenOutline(outline);
				fillQueue(queue);
			});
			const plateFramebuffer = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, plateFramebuffer);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outline.getLineTarget().lineTexture, 0);
			const pixels = readPixels();
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.deleteFramebuffer(plateFramebuffer);
			return pixels;
		};
		const staticLinePixels = readLinePixels((queue) => addStaticModel(queue, { lineId: 9 }));
		const lineDifferenceList = readDifferenceList(staticLinePixels, readLinePixels((queue) => queue.addSkinnedModel(model, identity, { lineId: 9 })));
		const lineCountList = NAME_LIST.map((name, plateIndex) => countPlate(staticLinePixels, plateIndex, (pixel) => pixel[2] === 9 && Math.abs(pixel[0] - 128) <= 1 && pixel[1] === 255));
		lineList.push("선의 판이 덮은 화소: " + lineCountList.join(", "));
		lineList.push("선의 판의 차이: " + lineDifferenceList.join(", "));
		NAME_LIST.forEach((name, plateIndex) => {
			const expectedCount = name === "Blend" || name === "ColorBlend" ? 0 : expectedCountList[plateIndex];
			check(lineCountList[plateIndex] === expectedCount, `${name}: 선의 판이 덮고 노멀이 보이는 쪽인 화소 ${lineCountList[plateIndex]} (바란 것 ${expectedCount})`);
			if (!VERTEX_ALPHA_LIST.includes(name)) {
				check(lineDifferenceList[plateIndex] <= 1, `${name}: 스킨 모형의 선의 판과 같음 (${lineDifferenceList[plateIndex]})`);
			}
		});
	}

	// 6. 면 버리기를 고르는 차례와 바깥선 껍데기. (그리기 꼴이 먼저, 없으면 재질의 것, 껍데기는 상관없다)
	{
		const createPlate = (isBack) => {
			const builder = new MeshBuilder();
			const normalZ = isBack ? -1 : 1;
			builder.addTriangles(new Float32Array([-0.4, -0.4, 0, 0.4, -0.4, 0, 0.4, 0.4, 0, -0.4, 0.4, 0]), new Float32Array([0, 0, normalZ, 0, 0, normalZ, 0, 0, normalZ, 0, 0, normalZ]), isBack ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3], identity, [0.9, 0.6, 0.3], 0, false, null, null);
			return renderer.createMesh(builder.readArrays());
		};
		const frontMesh = createPlate(false);
		const backMesh = createPlate(true);
		const createToon = (cullMode) => {
			const material = new ToonMaterial({ name: "cull" });
			material.setCullMode(cullMode);
			return material;
		};
		const caseList = [
			["앞면 back", frontMesh, {}, FULL],
			["뒷면 back", backMesh, {}, 0],
			["뒷면 off", backMesh, { cullMode: CullMode.off }, FULL],
			["앞면 off", frontMesh, { cullMode: CullMode.off }, FULL],
			["뒷면 front", backMesh, { cullMode: CullMode.front }, FULL],
			["앞면 front", frontMesh, { cullMode: CullMode.front }, 0],
			["툰 재질 off", backMesh, { material: createToon(CullMode.off) }, FULL],
			["툰 재질 off 를 꼴이 back 으로", backMesh, { material: createToon(CullMode.off), cullMode: CullMode.back }, 0],
			["Lit 재질 back 을 꼴이 off 로", backMesh, { material: new LitMaterial({}), cullMode: CullMode.off }, FULL],
			["Lit 재질 off 를 꼴이 back 으로", backMesh, { material: new LitMaterial({ cullMode: CullMode.off }), cullMode: CullMode.back }, 0],
			["거울 행렬의 앞면 back", frontMesh, {}, FULL, Matrix4.createScale(-1, 1, 1)],
			["거울 행렬의 뒷면 off", backMesh, { cullMode: CullMode.off }, FULL, Matrix4.createScale(-1, 1, 1)],
		];
		const countList = caseList.map(([, caseMesh, options, , matrix]) => {
			const pixels = drawQueue((queue) => queue.addMesh(caseMesh, matrix !== undefined ? matrix : identity, options));
			let count = 0;
			for (let index = 0; index < SIZE * SIZE; ++index) {
				count += isCovered(pixels.subarray(index * 4, index * 4 + 3)) ? 1 : 0;
			}
			return count;
		});
		lineList.push("면 버리기마다 덮은 화소: " + countList.join(", "));
		caseList.forEach(([name, , , expectedCount], index) => check(countList[index] === expectedCount, `${name}: ${countList[index]} (바란 것 ${expectedCount})`));
		check(!drawQueue((queue) => queue.addMesh(backMesh, identity, { cullMode: "both" })).some((value, index) => index % 4 !== 3 && value > 0), "CullMode 가 아닌 값은 주지 않은 것과 같음");
		// 앞면만 그리는 것과 양면을 그리는 것이 섞여도 자동 인스턴싱이 묶지 않는다.
		const mixedPixels = drawQueue((queue) => {
			queue.addMesh(backMesh, Matrix4.createTranslation(-1, 0, 0), {});
			queue.addMesh(backMesh, Matrix4.createTranslation(1, 0, 0), { cullMode: CullMode.off });
		});
		let leftCount = 0;
		let rightCount = 0;
		for (let index = 0; index < SIZE * SIZE; ++index) {
			const isPixelCovered = isCovered(mixedPixels.subarray(index * 4, index * 4 + 3));
			leftCount += isPixelCovered && index % SIZE < SIZE / 2 ? 1 : 0;
			rightCount += isPixelCovered && index % SIZE >= SIZE / 2 ? 1 : 0;
		}
		check(leftCount === 0 && rightCount === FULL, `섞인 줄 (${leftCount}, ${rightCount})`);
		const shellBuilder = new MeshBuilder();
		shellBuilder.addPart(createBoxGeometry(1, 1, 1), identity, "#c08060", { outlineWidth: 0.1 });
		const shellMesh = renderer.createMesh(shellBuilder.readArrays());
		const drawShell = (options) => drawQueue((queue) => queue.addMesh(shellMesh, Matrix4.createRotationY(0.6), options), null, 1);
		setSunLight();
		renderer.setOutlineColor([0.2, 0.9, 0.4, 1]);
		const shellPixels = drawShell({ isBodyDrawn: false });
		const shellOffPixels = drawShell({ isBodyDrawn: false, cullMode: CullMode.off });
		let shellCount = 0;
		for (let index = 0; index < SIZE * SIZE; ++index) {
			shellCount += isCovered(shellPixels.subarray(index * 4, index * 4 + 3)) ? 1 : 0;
		}
		check(shellCount > 1000 && shellPixels.every((value, index) => value === shellOffPixels[index]), `바깥선 껍데기는 cullMode 와 상관없음 (${shellCount})`);
		check(gl.isEnabled(gl.CULL_FACE) === false || gl.getParameter(gl.CULL_FACE_MODE) === gl.BACK, "그린 뒤 면 버리기 상태가 돌아옴");
	}

	// 7. 미리 짓기 뒤 첫 프레임에 짓지 않는다.
	{
		const prewarmContext = createContext();
		const prewarmRenderer = new ToonRenderer(prewarmContext);
		const prewarmMesh = prewarmRenderer.createMesh(arrays);
		const prewarmTextureList = await Promise.all(readGlbImages(arrayBuffer).map(async (image) => prewarmRenderer.createTexture(await decodeGlbImage(image))));
		const queue = new DrawQueue3D();
		queue.setScreenOutline(new ScreenOutline(prewarmContext));
		createStaticOptionsList(arrays.materialRanges, prewarmTextureList).forEach((options) => queue.addMesh(prewarmMesh, identity, options));
		const shadowMap = new ShadowMap(prewarmContext, 64);
		await prewarmRenderer.prewarmDrawQueue(queue).wait();
		let linkCount = 0;
		const linkProgram = prewarmContext.linkProgram.bind(prewarmContext);
		prewarmContext.linkProgram = (program) => {
			linkCount += 1;
			linkProgram(program);
		};
		queue.drawShadows(prewarmRenderer, shadowMap);
		queue.drawWithMatrices(prewarmRenderer, viewMatrix, projectionMatrix);
		lineList.push(`미리 짓기 뒤 첫 프레임의 linkProgram ${linkCount}`);
		check(linkCount === 0, `미리 짓기 뒤 첫 프레임에 짓지 않음 (${linkCount})`);
		check(prewarmContext.getError() === 0, "미리 짓기 컨텍스트의 GL 오류 없음");
	}
	const glError = gl.getError();
	check(glError === 0, `GL 오류 없음 (${glError})`);
	return { resultList: resultList, lineList: lineList };
}

const consoleErrorList = [];
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("favicon") && !message.text().includes("404")) {
			consoleErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => consoleErrorList.push(String(error)));
	await gotoPage(page, "http://127.0.0.1:" + server.address().port + "/");
	const result = await page.evaluate(runPageTest);
	for (const line of result.lineList) {
		console.log(line);
	}
	for (const entry of result.resultList) {
		if (!entry.isPassed) {
			console.log("틀림: " + entry.message);
		}
	}
	for (const entry of result.resultList) {
		check(entry.isPassed, entry.message);
	}
}
finally {
	await browser.close();
	server.close();
}
check(consoleErrorList.length === 0, "콘솔 오류 없음 (" + consoleErrorList.join(" / ") + ")");
finish("glbmaterialfollowchrome");

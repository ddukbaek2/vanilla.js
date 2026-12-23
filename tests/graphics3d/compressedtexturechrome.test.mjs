//==============================================================================
// 압축 텍스처를 올려 그리기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/compressedtexturechrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 64 x 64 캔버스에 그린다. 러스트 판 시험(src/core/compressedtexturetests.rs)과 같은 바이트, 같은 장면, 같은 기준이다.
// - 이 기기가 받는 꼴마다 단색 그림을 2D 로 그려 화소 값을 보고, 받지 않는 꼴은 아무것도 그리지 않고 3D 는 던지는지 본다. (받는 꼴과 받지 않는 꼴을 찍는다)
//   COMPRESSED_TEXTURE_SWIFTSHADER=1 이면 소프트웨어 렌더러(SwiftShader)로 돌린다. (이 맥의 GPU 가 받지 않는 꼴을 보려고)
// - 2D: 두 색 그림을 같은 픽셀의 캔버스와 견준다. (그대로, 조각, 틴트와 전역 알파, 나인 슬라이스, 스프라이트) 밉맵 단계는 파일의 색이 나온다. 한 단계뿐이면 밉맵 설정을 켜도 그려진다.
// - 3D: 툰 렌더러에서 RGBA8 텍스처와 견준다. (감마, 선형 색 공간) BC5 노멀 맵은 세 채널 노멀 맵과 같다. Material 의 이미지 서술과 createTextureAsync 도 KTX2 바이트를 받는다.
// - GPU 메모리 셈에 압축된 크기로 잡힌다.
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

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>compressedtexture</title><body></body>");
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
// 페이지에서 도는 시험. (검사마다 { message, isPassed } 를 모아 돌려준다)
//==============================================================================
async function runPageTest() {
	const { Graphic, CompressedTexture, CompressedTextureFormat, CompressedImage, ColorSpace, Rect, Vector2, Vector3, Color, Matrix4, Pivot, WorldNode, Sprite, ShadowImage, Material, SkinnedModelRenderer, ToonRenderer, MeshBuilder, createSphereGeometry } = await import("/import.js");
	const { buildBc1Block, buildKtx2, buildSolidBlock, buildSolidLevels, fillLevel, readSolidColor } = await import("/tests/core/compressedtexturefiles.mjs");
	const SIZE = 64;
	const BACKGROUND = [64, 96, 128];
	const RED = [255, 0, 0, 255];
	const GREEN = [0, 255, 0, 255];
	const BLUE = [0, 0, 255, 255];
	const WHITE = [255, 255, 255, 255];
	const resultList = [];
	const check = (condition, message) => {
		resultList.push({ message: message, isPassed: condition === true });
	};
	const canvas = document.createElement("canvas");
	canvas.width = SIZE;
	canvas.height = SIZE;
	const graphic = new Graphic(canvas, true, false);
	const gl = graphic.getWebGL2RenderingContext();
	const drawFrame = (drawCallback) => {
		graphic.applySettings(null);
		graphic.setFillColor("#406080");
		graphic.drawRect(Rect.create(0, 0, SIZE, SIZE));
		drawCallback();
		graphic.flushBatch();
		return graphic.readFramebufferPixels().pixels;
	};
	const readPixel = (pixels, x, y) => Array.from(pixels.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3));
	const readMaximumDifference = (first, second) => first.reduce((maximum, value, index) => Math.max(maximum, Math.abs(value - second[index])), 0);
	const isNear = (first, second, tolerance) => first.every((value, index) => Math.abs(value - second[index]) <= tolerance);
	const clearPixels = drawFrame(() => {});

	// 받는 꼴과 받지 않는 꼴.
	const formatList = Object.values(CompressedTextureFormat).filter((format) => format !== CompressedTextureFormat.rgba16Float); // 누르지 않은 실수 꼴은 lightmapbakechrome.test.mjs 가 본다.
	const supportedList = formatList.filter((format) => CompressedTexture.isFormatSupported(gl, format));
	const unsupportedList = formatList.filter((format) => !supportedList.includes(format));
	check(supportedList.includes("bc1Rgb") && supportedList.includes("bc3") || supportedList.includes("astc4x4") || supportedList.includes("etc2Rgba8"), "한 갈래는 받는다");
	check(CompressedTexture.selectFormat(gl, [...unsupportedList, ...supportedList]) === supportedList[0] && CompressedTexture.selectFormat(gl, unsupportedList) === null && !CompressedTexture.isFormatSupported(gl, "png"), "받는 첫 꼴을 고른다");

	// 꼴마다 단색. (알파가 온전한 꼴은 미리 곱한 반투명도)
	const createTexture = async (format, width, height, levelBytesList, options) => await CompressedTexture.createFromBytes(buildKtx2(format, width, height, levelBytesList, options));
	for (const format of supportedList) {
		const isFullAlpha = !["bc1Rgb", "bc1Rgba", "bc4", "bc5", "etc2Rgb8", "etc2Rgb8a1"].includes(format);
		for (const color of isFullAlpha ? [[201, 101, 51, 255], [121, 61, 31, 127]] : [[201, 101, 51, 255]]) {
			const solidTexture = await createTexture(format, 16, 16, buildSolidLevels(format, 16, 16, [color]), { isAlphaPremultiplied: true, isColorData: !["bc4", "bc5"].includes(format) });
			const pixels = drawFrame(() => graphic.drawImage(solidTexture.getImage(), Vector2.create(24, 24), Vector2.create(16, 16)));
			const solidColor = readSolidColor(format, color);
			const expected = BACKGROUND.map((value, channel) => solidColor[channel] + value * (1 - solidColor[3] / 255));
			check(isNear(readPixel(pixels, 32, 32), expected, 3) && readPixel(pixels, 20, 32).join() === BACKGROUND.join(), format + " 의 색 " + readPixel(pixels, 32, 32) + " (맞는 값 " + expected.map(Math.round) + ")");
		}
	}
	const toonRenderer = new ToonRenderer(gl);
	for (const format of unsupportedList) {
		const unsupportedTexture = await createTexture(format, 8, 8, buildSolidLevels(format, 8, 8, [RED]), { isAlphaPremultiplied: true });
		const drawUnsupported = () => drawFrame(() => graphic.drawImage(unsupportedTexture.getImage(), Vector2.create(24, 24), Vector2.create(16, 16)));
		check(readMaximumDifference(drawUnsupported(), clearPixels) === 0 && readMaximumDifference(drawUnsupported(), clearPixels) === 0, format + " 은 받지 않아 그리지 않는다");
		unsupportedTexture.setAlphaPremultiplied(false);
		let message = "";
		try {
			toonRenderer.createCompressedTexture(unsupportedTexture, { isColorData: false });
		}
		catch (error) {
			message = error.message;
		}
		check(message.includes("받지 않는 꼴이다 (" + format), format + " 은 3D 에서 까닭을 알린다 " + message);
	}

	// 두 색 그림을 같은 픽셀의 캔버스와 견주기. (BC1 이나 이 기기가 받는 첫 꼴의 블록 단위 색, 왼쪽 위 빨강, 오른쪽 위 초록, 왼쪽 아래 파랑, 오른쪽 아래 하양)
	const blockFormat = supportedList.includes("bc1Rgb") ? "bc1Rgb" : supportedList.find((format) => format === "astc4x4");
	const buildCells = (format, blockCount, colorList) => {
		const blockList = [];
		for (let blockY = 0; blockY < blockCount; ++blockY) {
			for (let blockX = 0; blockX < blockCount; ++blockX) {
				blockList.push(...buildSolidBlock(format, colorList[(blockY * 2 >= blockCount ? 2 : 0) + (blockX * 2 >= blockCount ? 1 : 0)]));
			}
		}
		return new Uint8Array(blockList);
	};
	const buildCellPixels = (size, colorList) => {
		const data = new Uint8ClampedArray(size * size * 4);
		for (let index = 0; index < size * size; ++index) {
			data.set(colorList[(Math.floor(index / size) * 2 >= size ? 2 : 0) + ((index % size) * 2 >= size ? 1 : 0)], index * 4);
		}
		return data;
	};
	const cellColorList = [RED, GREEN, BLUE, WHITE];
	const cellTexture = await createTexture(blockFormat, 16, 16, [buildCells(blockFormat, 4, cellColorList)], { isAlphaPremultiplied: true });
	const cellImage = cellTexture.getImage();
	const plainImage = document.createElement("canvas");
	plainImage.width = 16;
	plainImage.height = 16;
	plainImage.getContext("2d").putImageData(new ImageData(buildCellPixels(16, cellColorList), 16, 16), 0, 0);
	const position = Vector2.create(8, 8);
	const sceneTable = {
		"그대로": (image) => graphic.drawImage(image, position, Vector2.create(16, 16)),
		"늘려 그리기": (image) => graphic.drawImage(image, position, Vector2.create(47, 45)),
		"조각": (image) => graphic.drawImageWithImageRect(image, position, Vector2.create(16, 32), Rect.create(4, 0, 8, 16)),
		"틴트와 전역 알파": (image) => {
			graphic.setGlobalAlpha(0.5);
			graphic.setImageTintColor(new Color(1, 0.5, 0.25, 1));
			graphic.drawImage(image, position, Vector2.create(16, 16));
			graphic.setImageTintColor(null);
			graphic.setGlobalAlpha(1);
		},
		"나인 슬라이스": (image) => graphic.drawImageWithNineSlice(image, position, Vector2.create(48, 48), Rect.create(4, 4, 4, 4)),
		"보통 그림과 섞은 묶음": (image) => {
			graphic.drawImage(plainImage, Vector2.create(0, 0), Vector2.create(16, 16));
			graphic.drawImage(image, Vector2.create(10, 10), Vector2.create(16, 16));
			graphic.drawImage(plainImage, Vector2.create(20, 20), Vector2.create(16, 16));
		},
		"스프라이트": (image) => {
			const spriteNode = new WorldNode();
			spriteNode.setPivot(Pivot.topLeft);
			spriteNode.setLocalPosition(position);
			spriteNode.setContentSize(Vector2.create(32, 32));
			spriteNode.addComponent(Sprite).setImage(image);
			graphic.drawNode(spriteNode);
		},
	};
	for (const [sceneName, drawScene] of Object.entries(sceneTable)) {
		const plainPixels = drawFrame(() => drawScene(plainImage));
		const compressedPixels = drawFrame(() => drawScene(cellImage));
		const maximumDifference = readMaximumDifference(plainPixels, compressedPixels);
		check(maximumDifference <= 1 && readMaximumDifference(compressedPixels, clearPixels) > 0, sceneName + ": 보통 그림과 같다 (가장 큰 차이 " + maximumDifference + ")");
	}
	check(cellImage instanceof CompressedImage, "압축 그림");
	const shadowImage = new ShadowImage();
	shadowImage.setImage(cellImage);
	check(!shadowImage.getImage(), "ShadowImage 는 받지 않는다");

	// 밉맵 단계. (단계마다 색이 다르다, 20 x 12 는 줄인 단계가 4 의 배수가 아니다)
	const levelColorList = [RED, GREEN, BLUE, WHITE, RED];
	const drawMipmap = (image, width, height, isMipmapEnabled) => {
		graphic.setImageMipmapEnabled(isMipmapEnabled);
		const pixels = drawFrame(() => graphic.drawImage(image, Vector2.create(0, 0), Vector2.create(width, height)));
		graphic.setImageMipmapEnabled(false);
		return readPixel(pixels, 0, 0);
	};
	const mipmapImage = (await createTexture(blockFormat, 20, 12, buildSolidLevels(blockFormat, 20, 12, levelColorList), { isAlphaPremultiplied: true })).getImage();
	check(isNear(drawMipmap(mipmapImage, 20, 12, true), RED.slice(0, 3), 1), "0 단계의 색");
	check(isNear(drawMipmap(mipmapImage, 10, 6, true), GREEN.slice(0, 3), 1), "1 단계의 색 " + drawMipmap(mipmapImage, 10, 6, true));
	check(isNear(drawMipmap(mipmapImage, 5, 3, true), BLUE.slice(0, 3), 1), "2 단계의 색 " + drawMipmap(mipmapImage, 5, 3, true));
	check(isNear(drawMipmap(mipmapImage, 5, 3, false), RED.slice(0, 3), 1), "밉맵을 끄면 0 단계의 색");
	const shortChainImage = (await createTexture(blockFormat, 16, 16, buildSolidLevels(blockFormat, 16, 16, [RED, GREEN]), { isAlphaPremultiplied: true })).getImage();
	check(isNear(drawMipmap(shortChainImage, 2, 2, true), GREEN.slice(0, 3), 1), "끝까지 들지 않은 밉맵은 마지막 단계의 색 " + drawMipmap(shortChainImage, 2, 2, true));
	const singleLevelImage = (await createTexture(blockFormat, 16, 16, buildSolidLevels(blockFormat, 16, 16, [BLUE]), { isAlphaPremultiplied: true })).getImage();
	check(isNear(drawMipmap(singleLevelImage, 4, 4, true), BLUE.slice(0, 3), 1), "한 단계뿐인 그림은 밉맵을 켜도 그려진다");

	// 툰 렌더러의 바탕색과 노멀 맵. (구 하나, 같은 픽셀의 RGBA8 텍스처와 견준다)
	const drawSphere = (renderer, mesh, drawOptions) => {
		graphic.applySettings(null);
		gl.clearColor(0.25, 0.375, 0.5, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.8, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.6, 1, 0.1, 50));
		renderer.drawMesh(mesh, Matrix4.createIdentity(), drawOptions);
		renderer.endFrame();
		const pixels = new Uint8Array(SIZE * SIZE * 4);
		gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const toonColorList = [[132, 130, 132, 255], [255, 130, 0, 255], [0, 255, 132, 255], [132, 0, 255, 255]];
	const readBlockColors = (format, colorList) => colorList.map((color) => readSolidColor(format, color).map(Math.round));
	const toonCompressed = await createTexture(blockFormat, 16, 16, [buildCells(blockFormat, 4, toonColorList)]);
	const toonPlain = { width: 16, height: 16, data: new Uint8Array(buildCellPixels(16, readBlockColors(blockFormat, toonColorList)).buffer) };
	for (const colorSpace of [ColorSpace.gamma, ColorSpace.linear]) {
		const renderer = new ToonRenderer(gl, { colorSpace: colorSpace });
		const builder = new MeshBuilder();
		builder.addPart(createSphereGeometry(0.8, 32, 16), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const mesh = renderer.createMesh(builder.readArrays());
		const compressedTexture = renderer.createCompressedTexture(toonCompressed, { anisotropy: 4 });
		const plainTexture = renderer.createTexture(toonPlain, { isMipmapped: false });
		const untexturedPixels = drawSphere(renderer, mesh, {});
		const compressedPixels = drawSphere(renderer, mesh, { baseColorTexture: compressedTexture });
		const maximumDifference = readMaximumDifference(compressedPixels, drawSphere(renderer, mesh, { baseColorTexture: plainTexture }));
		check(maximumDifference <= 3 && readMaximumDifference(compressedPixels, untexturedPixels) > 60, colorSpace + " 의 바탕색 텍스처 (가장 큰 차이 " + maximumDifference + ")");
		const asyncTexture = await renderer.createTextureAsync(buildKtx2(blockFormat, 16, 16, [buildCells(blockFormat, 4, toonColorList)]));
		check(readMaximumDifference(compressedPixels, drawSphere(renderer, mesh, { baseColorTexture: asyncTexture })) === 0, colorSpace + " 의 createTextureAsync 는 KTX2 도 받는다");
		if (supportedList.includes("bc5")) {
			// 기운 노멀 (0.4980, 0.0039, 0.8672). 두 채널 맵은 z 를 되살린다.
			const normalFile = await createTexture("bc5", 4, 4, [new Uint8Array(buildSolidBlock("bc5", [191, 128, 0, 255]))]);
			const normalCompressed = renderer.createCompressedTexture(normalFile, { isColorData: false });
			const normalPlain = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([191, 128, 238, 255]) }, { isMipmapped: false, isColorData: false });
			const plainNormalPixels = drawSphere(renderer, mesh, { normalTexture: normalPlain });
			const normalDifference = readMaximumDifference(plainNormalPixels, drawSphere(renderer, mesh, { normalTexture: normalCompressed }));
			check(normalDifference <= 3 && readMaximumDifference(plainNormalPixels, untexturedPixels) > 20, colorSpace + " 의 BC5 노멀 맵 (가장 큰 차이 " + normalDifference + ")");
			const matcapTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([60, 60, 70, 255, 255, 255, 255, 255, 20, 200, 60, 255, 160, 160, 180, 255]) }, { isMipmapped: false, isRepeated: false });
			const plainMatcapPixels = drawSphere(renderer, mesh, { matcapTexture: matcapTexture, matcapNormalTexture: normalPlain });
			const matcapDifference = readMaximumDifference(plainMatcapPixels, drawSphere(renderer, mesh, { matcapTexture: matcapTexture, matcapNormalTexture: normalCompressed }));
			check(matcapDifference <= 3 && readMaximumDifference(plainMatcapPixels, drawSphere(renderer, mesh, { matcapTexture: matcapTexture })) > 20, colorSpace + " 의 BC5 매트캡 노멀 맵 (가장 큰 차이 " + matcapDifference + ")");
			let colorMessage = "";
			try {
				renderer.createCompressedTexture(normalFile);
			}
			catch (error) {
				colorMessage = error.message;
			}
			check(colorSpace === ColorSpace.linear ? colorMessage.includes("색으로 읽을 수 없다") : colorMessage === "", colorSpace + " 에서 BC5 를 색으로 " + colorMessage);
		}
		let premultipliedMessage = "";
		try {
			renderer.createCompressedTexture(await createTexture("bc7", 4, 4, buildSolidLevels("bc7", 4, 4, [RED]), { isAlphaPremultiplied: true }));
		}
		catch (error) {
			premultipliedMessage = error.message;
		}
		check(premultipliedMessage.includes("미리 곱한 알파라 3D"), "미리 곱한 알파는 3D 가 받지 않는다");
	}

	// Material 의 이미지 서술. (바이트로 가린다, 노멀 칸의 채널 수를 셰이더에 알린다)
	const skinnedModelRenderer = new SkinnedModelRenderer(gl);
	const shaderProgram = skinnedModelRenderer.getShaderProgram();
	const description = Material.createDefaultDescription();
	description.baseColorImage = Material.createImageDescription(buildKtx2(blockFormat, 16, 16, buildSolidLevels(blockFormat, 16, 16, levelColorList), { isColorData: true }), "image/ktx2", { isColorData: true, anisotropy: 4 });
	const readTwoChannelUniform = (material) => {
		gl.useProgram(shaderProgram.getProgram());
		material.apply(shaderProgram);
		return Number(gl.getUniform(shaderProgram.getProgram(), gl.getUniformLocation(shaderProgram.getProgram(), "isNormalMapTwoChannel")));
	};
	const levelByteCount = (await CompressedTexture.createFromBytes(description.baseColorImage.bytes)).getByteCount();
	const material = await Material.createFromDescription(gl, shaderProgram, description);
	check(material.getTextureByteCount() === levelByteCount + 7 * 4 && readTwoChannelUniform(material) === 0, "Material 의 텍스처 바이트 " + material.getTextureByteCount());
	if (supportedList.includes("bc5")) {
		description.normalImage = Material.createImageDescription(buildKtx2("bc5", 4, 4, [new Uint8Array(buildSolidBlock("bc5", [191, 128, 0, 255]))]));
		const normalMaterial = await Material.createFromDescription(gl, shaderProgram, description);
		check(readTwoChannelUniform(normalMaterial) === 1 && readTwoChannelUniform(material) === 0, "두 채널 노멀 맵을 셰이더에 알린다");
		normalMaterial.destroy();
		description.normalImage = null;
	}
	const readFlipMessage = async (orientation) => {
		description.baseColorImage = Material.createImageDescription(buildKtx2(blockFormat, 4, 4, buildSolidLevels(blockFormat, 4, 4, [RED]), { keyValues: { KTXorientation: orientation } }), null, { flipY: true });
		try {
			(await Material.createFromDescription(gl, shaderProgram, description)).destroy();
			return "";
		}
		catch (error) {
			return error.message;
		}
	};
	check((await readFlipMessage("rd")).includes("뒤집을 수 없다") && (await readFlipMessage("ru")) === "", "flipY 는 아래 줄부터 든 파일에만 켤 수 있다");

	// GPU 메모리 셈. (RGBA8 이면 1024 바이트인 그림)
	graphic.enableGpuMemoryTracking();
	const readTextureBytes = () => graphic.readGpuMemoryUsage().kindTable.texture.bytes;
	const previousTextureBytes = readTextureBytes();
	const trackedTexture = await createTexture(blockFormat, 16, 16, buildSolidLevels(blockFormat, 16, 16, levelColorList), { isAlphaPremultiplied: true });
	drawFrame(() => graphic.drawImage(trackedTexture.getImage(), position, Vector2.create(16, 16)));
	const trackedByteCount = readTextureBytes() - previousTextureBytes;
	check(trackedByteCount === trackedTexture.getByteCount() && trackedByteCount === fillLevel(blockFormat, 16, 16, buildSolidBlock(blockFormat, RED)).length + [8, 4, 2, 1].reduce((sum, size) => sum + fillLevel(blockFormat, size, size, buildSolidBlock(blockFormat, RED)).length, 0), "GPU 메모리에 압축된 크기로 잡힌다 (" + trackedByteCount + ")");
	const storageTexture = gl.createTexture();
	gl.bindTexture(gl.TEXTURE_2D, storageTexture);
	const beforeStorageBytes = readTextureBytes();
	gl.texStorage2D(gl.TEXTURE_2D, 1, blockFormat === "bc1Rgb" ? 0x83F0 : 0x93B0, 16, 16);
	check(readTextureBytes() - beforeStorageBytes === trackedTexture.getLevelBytes(0).length, "texStorage2D 의 압축 꼴도 블록 수로 센다");
	gl.deleteTexture(storageTexture);

	// 두 색이 한 블록에 든 BC1.
	if (blockFormat === "bc1Rgb") {
		const twoColorImage = (await createTexture("bc1Rgb", 4, 4, [new Uint8Array(buildBc1Block(RED, BLUE))])).getImage();
		const pixels = drawFrame(() => graphic.drawImage(twoColorImage, Vector2.create(0, 0), Vector2.create(4, 4)));
		check(isNear(readPixel(pixels, 1, 1), RED.slice(0, 3), 1) && isNear(readPixel(pixels, 2, 1), BLUE.slice(0, 3), 1), "한 블록의 두 색");
	}
	const errorCode = gl.getError();
	check(errorCode === gl.NO_ERROR, "GL 오류가 없다 (" + errorCode + ")");
	return { resultList: resultList, supportedList: supportedList, unsupportedList: unsupportedList };
}

const browser = await launchBrowser(puppeteer, { executablePath, headless: true, protocolTimeout: 540000, timeout: 180000, args: process.env.COMPRESSED_TEXTURE_SWIFTSHADER === "1" ? ["--use-angle=swiftshader"] : [] });
let resultList = null;
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => console.log("페이지 오류: " + error.message));
	await gotoPage(page, "http://127.0.0.1:" + port + "/", { timeout: 180000 });
	const pageResult = await page.evaluate(runPageTest);
	resultList = pageResult.resultList;
	console.log("  받는 꼴: " + pageResult.supportedList.join(", "));
	console.log("  받지 않아 올려 보지 못한 꼴: " + pageResult.unsupportedList.join(", "));
}
finally {
	await browser.close();
	server.close();
}
const failedList = resultList.filter((result) => !result.isPassed);
for (const result of failedList) {
	console.log("  실패: " + result.message);
}
for (const result of resultList) {
	check(result.isPassed, result.message);
}
finish("압축 텍스처 크롬 시험");

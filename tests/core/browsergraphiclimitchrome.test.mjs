//==============================================================================
// 브라우저와 GPU 한계 살피기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/browsergraphiclimitchrome.test.mjs)
// - 크롬은 두 한계가 없다. 그래서 한계가 있는 기기(애플 모바일 GPU, 사파리)의 버릇을 흉내 내어 다른 길이 도는지 본다.
// - 1. 흉내 내지 않으면 깊이 24 비트이고, 그림은 ImageBitmap 이다.
// - 2. 24 비트 깊이의 비교 거르기를 하지 않는 기기: 그림자 판 둘(ShadowMap, ShadowAtlas)이 16 비트로 지어지고 GL 오류가 없다. 앞머리 그림자의 깊이 판은 24 비트 그대로다. (화면 보기의 원근 깊이)
//      32 비트 실수 텍스처를 거르는 기기는 살피지 않는다.
// - 3. createImageBitmap 이 알파를 곱했다가 되나누는 브라우저: 알파가 있는 PNG 가 그림 요소로 풀리고, 올린 화소가 파일 그대로다. (decodeGlbImage, createTexture, createTextureAsync, RGBM 라이트맵)
//      알파가 없는 PNG 와 JPEG 는 ImageBitmap 그대로다.
// - 4. 그림 머리로 알파가 있을 수 있는지 가르기.
// - 러스트 판은 src/core/browsergraphiclimit.rs 다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");

//==============================================================================
// PNG 짓기. (거르기 없는 8 비트, 색 꼴 2 는 RGB, 6 은 RGBA)
//==============================================================================
function buildPng(width, height, colorType, pixels) {
	const createChunk = (name, data) => {
		const chunk = Buffer.alloc(12 + data.length);
		chunk.writeUInt32BE(data.length, 0);
		chunk.write(name, 4, "latin1");
		data.copy(chunk, 8);
		chunk.writeUInt32BE(zlib.crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
		return chunk;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = colorType;
	const rowByteCount = width * (colorType === 6 ? 4 : 3);
	const rows = Buffer.alloc((rowByteCount + 1) * height);
	for (let y = 0; y < height; ++y) {
		Buffer.from(pixels).copy(rows, y * (rowByteCount + 1) + 1, y * rowByteCount, (y + 1) * rowByteCount);
	}
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), createChunk("IHDR", header), createChunk("IDAT", zlib.deflateSync(rows)), createChunk("IEND", Buffer.alloc(0))]);
}

// 알파가 작은 텍셀이 많은 그림. (알파를 곱했다가 되나누면 색이 크게 바뀐다)
const SIZE = 16;
const alphaPixels = Array.from({ length: SIZE * SIZE }, (value, index) => [(index * 37) % 256, (index * 91 + 13) % 256, (index * 53 + 101) % 256, index % 4 === 3 ? 255 : 1 + index % 9]).flat();
const opaquePixels = Array.from({ length: SIZE * SIZE * 3 }, (value, index) => (index * 29) % 256);
const alphaPng = buildPng(SIZE, SIZE, 6, alphaPixels);
const opaquePng = buildPng(SIZE, SIZE, 2, opaquePixels);

const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>browsergraphiclimit</title><body></body>");
		return;
	}
	if (requestPath === "/alpha.png" || requestPath === "/opaque.png") {
		response.writeHead(200, { "Content-Type": "image/png" });
		response.end(requestPath === "/alpha.png" ? alphaPng : opaquePng);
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
const executablePath = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
].find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });

//==============================================================================
// 흉내마다 새 쪽에서 돌리기. (살핀 결과를 모듈이 기억하므로)
//==============================================================================
async function runCase(limit) {
	const page = await browser.newPage();
	const errorList = [];
	page.on("pageerror", (error) => errorList.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
			errorList.push(message.text());
		}
	});
	try {
		await gotoPage(page, "http://127.0.0.1:" + port + "/");
		const result = await page.evaluate(async (limit, size) => {
			const prototype = WebGL2RenderingContext.prototype;
			const depthFormatList = [];
			let contextCount = 0;
			const originalGetContext = HTMLCanvasElement.prototype.getContext;
			const originalOffscreenGetContext = OffscreenCanvas.prototype.getContext;
			OffscreenCanvas.prototype.getContext = function (...argumentList) {
				contextCount += 1;
				return originalOffscreenGetContext.apply(this, argumentList);
			};
			// 깊이 텍스처의 꼴을 적고, 24 비트 깊이의 선형 거르기를 가장 가까운 텍셀로 바꾼다. (애플 모바일 GPU 의 버릇)
			const originalTexImage2D = prototype.texImage2D;
			const originalTexParameteri = prototype.texParameteri;
			const preciseDepthTextureSet = new WeakSet();
			prototype.texImage2D = function (...argumentList) {
				if (argumentList[2] === this.DEPTH_COMPONENT24 || argumentList[2] === this.DEPTH_COMPONENT16) {
					depthFormatList.push([argumentList[2] === this.DEPTH_COMPONENT24 ? 24 : 16, argumentList[3]]);
					if (argumentList[2] === this.DEPTH_COMPONENT24) {
						preciseDepthTextureSet.add(this.getParameter(this.TEXTURE_BINDING_2D));
					}
				}
				return originalTexImage2D.apply(this, argumentList);
			};
			if (limit.isDepthUnfiltered) {
				prototype.texParameteri = function (target, name, value) {
					const isPreciseDepth = target === this.TEXTURE_2D && preciseDepthTextureSet.has(this.getParameter(this.TEXTURE_BINDING_2D));
					return originalTexParameteri.call(this, target, name, isPreciseDepth && value === this.LINEAR ? this.NEAREST : value);
				};
			}
			if (limit.hasNoFloatFilter) {
				const originalGetSupportedExtensions = prototype.getSupportedExtensions;
				prototype.getSupportedExtensions = function () {
					return originalGetSupportedExtensions.call(this).filter((name) => name !== "OES_texture_float_linear");
				};
			}
			if (limit.isSafari) {
				Object.defineProperty(navigator, "vendor", { get: () => "Apple Computer, Inc." });
				const originalCreateImageBitmap = globalThis.createImageBitmap;
				// 알파를 곱해 8 비트로 담았다가 되나눈 색. (사파리의 ImageBitmap)
				globalThis.createImageBitmap = async (source, options) => {
					const bitmap = await originalCreateImageBitmap(source, options);
					const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
					const context = canvas.getContext("2d");
					context.drawImage(bitmap, 0, 0);
					return originalCreateImageBitmap(context.getImageData(0, 0, bitmap.width, bitmap.height), options);
				};
			}

			const vanilla = await import("/import.js");
			const { ShadowMap, ShadowAtlas, ToonRenderer, decodeGlbImage, Lightmap } = vanilla;
			const canvas = document.createElement("canvas");
			const gl = originalGetContext.call(canvas, "webgl2");
			contextCount = 0;
			const output = {};
			const shadowMap = new ShadowMap(gl, 256);
			const shadowAtlas = new ShadowAtlas(gl, 512);
			output.probeContextCount = contextCount;
			output.depthFormatList = depthFormatList.filter(([bits, width]) => width >= 256);
			shadowMap.destroy();
			shadowAtlas.destroy();
			const { HairShadowTarget } = await import("/src/graphics3d/hairshadow.js");
			const hairShadowTarget = new HairShadowTarget(gl);
			hairShadowTarget.resize(300, 200);
			output.hairDepthBits = depthFormatList.at(-1)[0];
			hairShadowTarget.destroy();

			const renderer = new ToonRenderer(gl);
			const readPixels = (texture) => {
				const framebuffer = gl.createFramebuffer();
				gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
				gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
				const pixels = new Uint8Array(size * size * 4);
				gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
				gl.bindFramebuffer(gl.FRAMEBUFFER, null);
				gl.deleteFramebuffer(framebuffer);
				return Array.from(pixels);
			};
			const alphaBytes = new Uint8Array(await (await fetch("/alpha.png")).arrayBuffer());
			const opaqueBytes = new Uint8Array(await (await fetch("/opaque.png")).arrayBuffer());
			const alphaImage = await decodeGlbImage({ mimeType: "image/png", data: alphaBytes });
			const opaqueImage = await decodeGlbImage({ mimeType: "image/png", data: opaqueBytes });
			output.alphaKind = alphaImage.constructor.name;
			output.opaqueKind = opaqueImage.constructor.name;
			output.imageSize = [alphaImage.width, alphaImage.height];
			output.isClosable = typeof alphaImage.close === "function";
			const isFlippedBefore = gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL);
			output.glbPixels = readPixels(renderer.createTexture(alphaImage, { isMipmapped: false }));
			output.asyncPixels = readPixels(await renderer.createTextureAsync(alphaBytes, { isMipmapped: false }));
			// 띠로 나눌 만큼 작은 값을 주어도 화소가 같다.
			output.splitPixels = readPixels(await renderer.createTextureAsync(alphaBytes, { isMipmapped: false, uploadBytesPerFrame: 256 }));
			output.streamedPixels = readPixels(await renderer.createTextureAsync(alphaBytes, { isStreamed: true }));
			output.opaquePixels = readPixels(await renderer.createTextureAsync(opaqueBytes, { isMipmapped: false }));
			output.lightmapPixels = readPixels((await Lightmap.createFromBytes(gl, alphaBytes, null, 4)).getColorTexture());
			output.isUnpackRestored = gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL) === isFlippedBefore;
			output.glError = gl.getError();
			const { isAlphaPossible } = await import("/src/core/graphic/browsergraphiclimit.js");
			const text = (value) => Array.from(value, (letter) => letter.charCodeAt(0));
			const png = (colorType, chunkName) => new Uint8Array([137, ...text("PNG\r\n\x1a\n"), 0, 0, 0, 13, ...text("IHDR"), 0, 0, 0, 1, 0, 0, 0, 1, 8, colorType, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, ...text("gAMA"), 0, 0, 177, 143, 0, 0, 0, 0, 0, 0, 0, 1, ...text(chunkName), 0, 0, 0, 0, 0, 0, 0, 0]);
			const webp = (chunkName) => new Uint8Array([...text("RIFF"), 0, 0, 0, 0, ...text("WEBP" + chunkName), ...new Array(20).fill(0)]);
			output.alphaPossibleList = [new Uint8Array([255, 216, 255, 224]), png(6, "IDAT"), png(4, "IDAT"), png(2, "IDAT"), png(3, "IDAT"), png(3, "tRNS"), webp("VP8 "), webp("VP8L"), webp("VP8X"), new Uint8Array(text("GIF89a"))].map((bytes) => isAlphaPossible(bytes));
			return output;
		}, limit, SIZE);
		checkEqual(errorList.join("\n"), "", "콘솔 오류 없음");
		return result;
	}
	finally {
		await page.close();
	}
}

let plain = null;
let unfiltered = null;
let filteredWithoutFloat = null;
let safari = null;
try {
	plain = await runCase({});
	filteredWithoutFloat = await runCase({ hasNoFloatFilter: true });
	unfiltered = await runCase({ hasNoFloatFilter: true, isDepthUnfiltered: true });
	safari = await runCase({ isSafari: true });
}
finally {
	await browser.close();
	server.close();
}

const readBits = (result) => result.depthFormatList.map(([bits]) => bits).join();
const expectedAlphaText = alphaPixels.join();
const expectedOpaqueText = Array.from({ length: SIZE * SIZE }, (value, index) => [...opaquePixels.slice(index * 3, index * 3 + 3), 255]).flat().join();

// 1. 흉내 없음.
checkEqual(readBits(plain), "24,24", "보통 기기의 그림자 깊이");
checkEqual(plain.probeContextCount, 0, "실수 텍스처를 거르는 기기는 살피지 않음");
checkEqual(plain.alphaKind, "ImageBitmap", "보통 브라우저의 알파 그림");

// 2. 깊이 거르기.
checkEqual(readBits(filteredWithoutFloat), "24,24", "실수 텍스처는 못 걸러도 깊이는 거르는 기기");
checkEqual(filteredWithoutFloat.probeContextCount, 1, "한 번만 살핌");
checkEqual(readBits(unfiltered), "16,16", "24 비트 깊이를 거르지 않는 기기의 그림자 깊이");
checkEqual(unfiltered.probeContextCount, 1, "거르지 않는 기기도 한 번만 살핌");
checkEqual(unfiltered.hairDepthBits, 24, "앞머리 그림자의 깊이");

// 3. 곧은 알파.
checkEqual(safari.alphaKind, "HTMLImageElement", "사파리의 알파 그림");
checkEqual(safari.opaqueKind, "ImageBitmap", "사파리의 불투명 그림");
checkEqual(safari.isClosable, true, "그림 요소도 close 를 부를 수 있음");
for (const [name, result] of Object.entries({ plain, unfiltered, safari })) {
	checkEqual(result.imageSize.join(), SIZE + "," + SIZE, name + " 그림 크기");
	for (const key of ["glbPixels", "asyncPixels", "splitPixels", "streamedPixels", "lightmapPixels"]) {
		checkEqual(result[key].join() === expectedAlphaText, true, name + " " + key + " 가 파일 그대로");
	}
	checkEqual(result.opaquePixels.join() === expectedOpaqueText, true, name + " 불투명 그림이 파일 그대로");
	checkEqual(result.isUnpackRestored, true, name + " 올리기 설정을 되돌림");
	checkEqual(result.glError, 0, name + " GL 오류 없음");
}

// 4. 그림 머리.
checkEqual(plain.alphaPossibleList.join(), "false,true,true,false,false,true,false,true,true,true", "알파가 있을 수 있는 그림 가르기");
finish("browsergraphiclimitchrome");

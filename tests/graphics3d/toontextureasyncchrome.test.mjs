//==============================================================================
// 툰 렌더러 비동기 텍스처 짓기 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toontextureasyncchrome.test.mjs)
// - createTextureAsync 가 Blob, ArrayBuffer, 주소 셋을 받아 짓는 텍스처가 같은 바이트를 createImageBitmap(곧은 알파, 색 바꾸기 없음) 으로 풀어
//   createTexture 에 넘긴 것과 0 층, 1 층(밉맵)까지 바이트가 같은지 본다. 줄 띠로 나눠 여러 프레임에 올린 것도 같은지 본다.
// - 박힌 색 프로필이 없는 PNG 는 그림 요소를 createTexture 에 넘긴 것과도 같은지 본다.
// - 선형 색 공간 렌더러(SRGB8_ALPHA8)도 나눠 올린 것과 한 번에 올린 것이 같은지 본다.
// - 다 지은 뒤 유닛 0 이 골라져 있고 UNPACK_SKIP_ROWS 와 UNPACK 표시가 앞과 같은지, 없는 주소는 거부되는지 본다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import zlib from "node:zlib";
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

// PNG 짓기. (8 비트 RGBA, 줄마다 거르기 0, 색 조각 없음)
const crcTable = new System.Uint32Array(256).map((value, index) => {
	let crc = index;
	for (let bit = 0; bit < 8; bit++) {
		crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
	}
	return crc >>> 0;
});
function createChunk(type, data) {
	const typeBytes = System.Buffer.from(type, "ascii");
	const lengthBytes = System.Buffer.alloc(4);
	lengthBytes.writeUInt32BE(data.length);
	let crc = 0xffffffff;
	for (const byte of System.Buffer.concat([typeBytes, data])) {
		crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	}
	const crcBytes = System.Buffer.alloc(4);
	crcBytes.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
	return System.Buffer.concat([lengthBytes, typeBytes, data, crcBytes]);
}
function createPng(width, height) {
	const rowList = [];
	for (let y = 0; y < height; y++) {
		const row = System.Buffer.alloc(1 + width * 4);
		for (let x = 0; x < width; x++) {
			row[1 + x * 4] = (y * 37 + x * 3) & 255;
			row[1 + x * 4 + 1] = (y * 91 + 17) & 255;
			row[1 + x * 4 + 2] = (255 - x) & 255;
			row[1 + x * 4 + 3] = (x * 7 + y * 3) & 255;
		}
		rowList.push(row);
	}
	const header = System.Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = 6;
	return System.Buffer.concat([
		System.Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		createChunk("IHDR", header),
		createChunk("IDAT", zlib.deflateSync(System.Buffer.concat(rowList))),
		createChunk("IEND", System.Buffer.alloc(0)),
	]);
}
const pngBytes = createPng(150, 101);

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>toontextureasync</title><body></body>");
		return;
	}
	if (requestPath === "/image/pattern.png") {
		response.writeHead(200, { "Content-Type": "image/png" });
		response.end(pngBytes);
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
		const { ToonRenderer, ColorSpace } = await import("/import.js");
		const canvas = document.createElement("canvas");
		canvas.width = 8;
		canvas.height = 8;
		document.body.appendChild(canvas);
		const gl = canvas.getContext("webgl2");
		const renderer = new ToonRenderer(gl);
		const linearRenderer = new ToonRenderer(gl, { colorSpace: ColorSpace.linear });
		const readTexture = (texture, width, height, level) => {
			const framebuffer = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, level);
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.deleteFramebuffer(framebuffer);
			return pixels;
		};
		const countDifferent = (left, right) => {
			let differentCount = 0;
			for (let index = 0; index < left.length; index++) {
				if (left[index] !== right[index]) {
					differentCount++;
				}
			}
			return differentCount;
		};
		// 두 텍스처의 0 층과 1 층 견주기. (다른 바이트 수)
		const compareTextures = (texture, expectedTexture, width, height) => {
			const levelZero = countDifferent(readTexture(texture, width, height, 0), readTexture(expectedTexture, width, height, 0));
			const levelOneWidth = Math.max(1, width >> 1);
			const levelOneHeight = Math.max(1, height >> 1);
			const levelOne = countDifferent(readTexture(texture, levelOneWidth, levelOneHeight, 1), readTexture(expectedTexture, levelOneWidth, levelOneHeight, 1));
			return levelZero + levelOne;
		};
		const createCanvasJpeg = async () => {
			const sourceCanvas = new OffscreenCanvas(97, 61);
			const context = sourceCanvas.getContext("2d");
			const gradient = context.createLinearGradient(0, 0, 97, 61);
			gradient.addColorStop(0, "rgb(255, 40, 0)");
			gradient.addColorStop(1, "rgb(0, 90, 255)");
			context.fillStyle = gradient;
			context.fillRect(0, 0, 97, 61);
			return sourceCanvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
		};
		const pngBlob = await (await fetch("/image/pattern.png")).blob();
		const jpegBlob = await createCanvasJpeg();
		const output = { caseList: [] };
		for (const [name, blob, rendererName] of [["pattern.png", pngBlob, "gamma"], ["photo.jpg", jpegBlob, "gamma"], ["pattern.png", pngBlob, "linear"]]) {
			const targetRenderer = rendererName === "linear" ? linearRenderer : renderer;
			const expectedBitmap = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none", imageOrientation: "from-image" });
			const width = expectedBitmap.width;
			const height = expectedBitmap.height;
			const expectedTexture = targetRenderer.createTexture(expectedBitmap, {});
			expectedBitmap.close();
			const wholeTexture = await targetRenderer.createTextureAsync(blob, { uploadBytesPerFrame: Infinity });
			const unpackBefore = [gl.getParameter(gl.UNPACK_SKIP_ROWS), gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL), gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL)].join(",");
			let frameCount = 0;
			let isCounting = true;
			const countFrame = () => {
				if (isCounting) {
					frameCount++;
					requestAnimationFrame(countFrame);
				}
			};
			requestAnimationFrame(countFrame);
			// 7 줄 띠로 나눠 올린다.
			const splitTexture = await targetRenderer.createTextureAsync(await blob.arrayBuffer(), { uploadBytesPerFrame: width * 4 * 7 });
			isCounting = false;
			const unpackAfter = [gl.getParameter(gl.UNPACK_SKIP_ROWS), gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL), gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL)].join(",");
			const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) - gl.TEXTURE0;
			const caseResult = {
				name: name + " " + rendererName, width, height, bandCount: Math.ceil(height / 7), frameCount,
				wholeDifferent: compareTextures(wholeTexture, expectedTexture, width, height),
				splitDifferent: compareTextures(splitTexture, expectedTexture, width, height),
				isUnpackKept: unpackBefore === unpackAfter, activeTexture,
			};
			if (name === "pattern.png" && rendererName === "gamma") {
				const urlTexture = await targetRenderer.createTextureAsync("/image/pattern.png");
				caseResult.urlDifferent = compareTextures(urlTexture, expectedTexture, width, height);
				const image = new Image();
				await new Promise((resolve) => {
					image.onload = resolve;
					image.src = URL.createObjectURL(blob);
				});
				const elementTexture = targetRenderer.createTexture(image, {});
				caseResult.elementDifferent = compareTextures(wholeTexture, elementTexture, width, height);
				targetRenderer.deleteTexture(urlTexture);
				targetRenderer.deleteTexture(elementTexture);
			}
			targetRenderer.deleteTexture(expectedTexture);
			targetRenderer.deleteTexture(wholeTexture);
			targetRenderer.deleteTexture(splitTexture);
			output.caseList.push(caseResult);
		}
		try {
			await renderer.createTextureAsync("/image/missing.png");
			output.isMissingRejected = false;
		}
		catch (error) {
			output.isMissingRejected = true;
		}
		try {
			await renderer.createTextureAsync(new Uint8Array([1, 2, 3, 4]));
			output.isBrokenRejected = false;
		}
		catch (error) {
			output.isBrokenRejected = true;
		}
		output.glError = gl.getError();
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

for (const caseResult of result.caseList) {
	console.log("  " + caseResult.name + " " + caseResult.width + "x" + caseResult.height + " 한 번에 다른 바이트 " + caseResult.wholeDifferent + ", 띠 " + caseResult.bandCount + " 개 " + caseResult.frameCount + " 프레임 다른 바이트 " + caseResult.splitDifferent
		+ (caseResult.urlDifferent !== undefined ? ", 주소 " + caseResult.urlDifferent + ", 그림 요소와 " + caseResult.elementDifferent : ""));
	check(caseResult.wholeDifferent === 0, caseResult.name + " 한 번에 올린 것이 createTexture(ImageBitmap) 와 같음");
	check(caseResult.splitDifferent === 0, caseResult.name + " 나눠 올린 것이 createTexture(ImageBitmap) 와 같음");
	check(caseResult.frameCount >= caseResult.bandCount - 1, caseResult.name + " 띠마다 프레임을 넘김 (" + caseResult.frameCount + " 프레임)");
	check(caseResult.isUnpackKept, caseResult.name + " UNPACK 상태가 앞과 같음");
	check(caseResult.activeTexture === 0, caseResult.name + " 유닛 0 이 골라져 있음");
	if (caseResult.urlDifferent !== undefined) {
		check(caseResult.urlDifferent === 0, caseResult.name + " 주소로 지은 것이 같음");
		check(caseResult.elementDifferent === 0, caseResult.name + " 색 프로필 없는 PNG 는 그림 요소를 createTexture 에 넘긴 것과 같음");
	}
}
check(result.isMissingRejected, "없는 주소는 거부");
check(result.isBrokenRejected, "풀지 못하는 바이트는 거부");
check(result.glError === 0, "GL 오류 " + result.glError);
console.log("툰 렌더러 비동기 텍스처 짓기 크롬 시험 통과 (" + checkCount + " 검사)");

//==============================================================================
// 브라우저와 GPU 의 한계 살피기. (안쪽용, 규격대로 부르면 오류 없이 다른 결과를 내는 기기를 실제로 한 번 그려 보고 가른다)
// - 살피기는 잠깐 짓는 1 화소 캔버스의 컨텍스트에서 한 번만 하고 결과를 기억한다. 부르는 쪽 컨텍스트의 상태는 건드리지 않는다.
// - 비교 깊이 텍스처의 선형 거르기: 애플 모바일 GPU 는 깊이 24 비트를 32 비트 실수로 지어 비교 거르기(2x2 PCF)를 하지 않고 가장 가까운 텍셀만 견준다. 그림자 가장자리가 계단으로 각진다. 16 비트는 거른다.
//   (Metal Feature Set Tables, Depth32Float 의 Filter 는 Mac2 만, Depth16Unorm 은 모두. 아이폰 SE2, 아이패드 미니 6 의 iOS 27 에서 확인)
// - 곧은 알파 그림: 사파리의 createImageBitmap 은 premultiplyAlpha 를 none 으로 주어도 알파를 곱했다가 되나눈 색을 준다. 알파가 작은 텍셀의 색이 뭉개진다. 그림 요소를 올리면 파일 그대로다. (같은 기기에서 확인)
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 살필 때 읽는 그림. (1 x 1 PNG, RGBA 137 155 206 3, 알파를 곱했다가 되나누면 색이 남지 않는다)
const PROBE_COLOR = System.Object.freeze([137, 155, 206, 3]);
const PROBE_PNG_BYTES = System.Object.freeze([
	137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84,
	120, 218, 99, 232, 156, 125, 142, 25, 0, 5, 153, 1, 246, 150, 85, 99, 144, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

// 비교 깊이 거르기를 살피는 셰이더. (깊이 0 과 1 인 두 텍셀의 한가운데를 0.5 와 견준다. 거르면 0.5, 거르지 않으면 0 이나 1)
const PROBE_VERTEX_SHADER = `#version 300 es
void main() {
	gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}
`;
const PROBE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform highp sampler2DShadow depthTexture;
out vec4 fragmentColor;
void main() {
	fragmentColor = vec4(textureLod(depthTexture, vec3(0.5, 0.5, 0.5), 0.0));
}
`;


//==============================================================================
// 전역 변수 목록.
//==============================================================================
let isPreciseDepthFilterableResult = null; // 24 비트 깊이의 비교 거르기 결과. (살피기 전이면 null)
let isStraightImageBitmapExactPromise = null; // 곧은 알파 ImageBitmap 결과. (살피기 전이면 null)
const fileColorElementSet = new System.WeakSet(); // decodeStraightImage 가 그림 요소로 돌려준 것. (올릴 때 색 프로필을 바꾸지 않는다)


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 잠깐 짓는 1 화소 컨텍스트에서 살피기. (끝나면 컨텍스트를 놓는다, 짓지 못하면 null)
//==============================================================================
/**
 * @param { Function } probe - (WebGL2RenderingContext) => 결과.
 * @returns { any } 결과나 null.
 */
function runProbe(probe) {
	try {
		const canvas = typeof System.OffscreenCanvas === "function" ? new System.OffscreenCanvas(1, 1) : System.document.createElement("canvas");
		canvas.width = 1;
		canvas.height = 1;
		const webGL2RenderingContext = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: false, antialias: false });
		if (webGL2RenderingContext === null) {
			return null;
		}
		try {
			return probe(webGL2RenderingContext);
		}
		finally {
			webGL2RenderingContext.getExtension("WEBGL_lose_context")?.loseContext();
		}
	}
	catch (error) {
		return null;
	}
}

//==============================================================================
// 24 비트 깊이 텍스처의 비교 읽기가 선형으로 걸러지는지 그려 보기.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 살피는 컨텍스트.
 * @returns { boolean } 거르면 true.
 */
function probeDepthFilter(webGL2RenderingContext) {
	const program = webGL2RenderingContext.createProgram();
	for (const [type, source] of [[webGL2RenderingContext.VERTEX_SHADER, PROBE_VERTEX_SHADER], [webGL2RenderingContext.FRAGMENT_SHADER, PROBE_FRAGMENT_SHADER]]) {
		const shader = webGL2RenderingContext.createShader(type);
		webGL2RenderingContext.shaderSource(shader, source);
		webGL2RenderingContext.compileShader(shader);
		webGL2RenderingContext.attachShader(program, shader);
	}
	webGL2RenderingContext.linkProgram(program);
	webGL2RenderingContext.useProgram(program);
	webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.createTexture());
	webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.DEPTH_COMPONENT24, 2, 1, 0, webGL2RenderingContext.DEPTH_COMPONENT, webGL2RenderingContext.UNSIGNED_INT, new System.Uint32Array([0, 0xffffffff]));
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_COMPARE_MODE, webGL2RenderingContext.COMPARE_REF_TO_TEXTURE);
	webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_COMPARE_FUNC, webGL2RenderingContext.LEQUAL);
	webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 3);
	const pixel = new System.Uint8Array(4);
	webGL2RenderingContext.readPixels(0, 0, 1, 1, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixel);
	return pixel[0] > 32 && pixel[0] < 224;
}

//==============================================================================
// 그림자 깊이 판의 깊이 형식. (24 비트, 비교 거르기를 24 비트에 하지 않는 기기면 16 비트)
// - 32 비트 실수 텍스처를 선형으로 거르는 GPU 는 깊이도 거르므로 살피지 않는다. (데스크톱과 대부분의 안드로이드)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그림자 판을 지을 컨텍스트.
 * @returns { number } 깊이 비트 수. (24 나 16)
 */
export function readFilterableDepthBits(webGL2RenderingContext) {
	if (isPreciseDepthFilterableResult === null) {
		const extensionList = webGL2RenderingContext.getSupportedExtensions();
		if (extensionList === null) {
			return 24; // 잃은 컨텍스트. (다음에 다시 살핀다)
		}
		isPreciseDepthFilterableResult = extensionList.includes("OES_texture_float_linear") || runProbe(probeDepthFilter) !== false;
	}
	return isPreciseDepthFilterableResult ? 24 : 16;
}

//==============================================================================
// 곧은 알파로 푼 ImageBitmap 의 색이 파일 그대로인지 살피기. (한 번만, 사파리만 살핀다)
//==============================================================================
/**
 * @returns { Promise<boolean> } 파일 그대로면 true.
 */
function readIsStraightImageBitmapExact() {
	if (isStraightImageBitmapExactPromise === null) {
		isStraightImageBitmapExactPromise = (async () => {
			if (typeof System.navigator !== "object" || System.navigator.vendor !== "Apple Computer, Inc.") {
				return true;
			}
			const imageBitmap = await System.createImageBitmap(new System.Blob([new System.Uint8Array(PROBE_PNG_BYTES)], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
			const isExact = runProbe((webGL2RenderingContext) => {
				webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.createTexture());
				webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, imageBitmap);
				webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.createFramebuffer());
				webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D), 0);
				const pixel = new System.Uint8Array(4);
				webGL2RenderingContext.readPixels(0, 0, 1, 1, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixel);
				return PROBE_COLOR.every((value, index) => value === pixel[index]);
			});
			imageBitmap.close();
			return isExact === true;
		})().catch(() => false);
	}
	return isStraightImageBitmapExactPromise;
}

//==============================================================================
// 그림 파일에 알파가 있을 수 있는지. (앞 바이트만 본다, 모르는 꼴이면 있다고 본다)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 그림 파일의 앞 바이트.
 * @returns { boolean } 알파가 없다고 확실하면 false.
 */
export function isAlphaPossible(bytes) {
	const readText = (offset) => System.String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return false;
	}
	if (bytes.length >= 30 && readText(0) === "RIFF" && readText(8) === "WEBP") {
		return readText(12) !== "VP8 ";
	}
	if (bytes.length >= 33 && bytes[0] === 0x89 && readText(1) === "PNG\r" && readText(12) === "IHDR") {
		const colorType = bytes[25];
		if (colorType === 4 || colorType === 6) {
			return true;
		}
		// 팔레트와 색 PNG 는 IDAT 앞에 tRNS 가 있으면 알파가 있다.
		for (let offset = 33; offset + 8 <= bytes.length;) {
			const chunkType = readText(offset + 4);
			if (chunkType === "IDAT") {
				return false;
			}
			if (chunkType === "tRNS") {
				return true;
			}
			offset += 12 + ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];
		}
	}
	return true;
}

//==============================================================================
// 곧은 알파 그대로 그림을 풀기. (createImageBitmap, 알파 색이 뭉개지는 브라우저에서는 알파가 있는 그림만 그림 요소)
// - 그림 요소는 runWithFileColors 로 올린다. close 는 ImageBitmap 처럼 부를 수 있게 붙인 빈 함수다.
//==============================================================================
/**
 * @param { Blob } blob - 그림 파일의 바이트.
 * @param { object } bitmapOptions - createImageBitmap 의 옵션. (premultiplyAlpha 는 none)
 * @returns { Promise<ImageBitmap | HTMLImageElement> } 푼 그림. (풀지 못하면 거부된다)
 */
export async function decodeStraightImage(blob, bitmapOptions) {
	if (typeof System.Image !== "function" || !(blob instanceof System.Blob) || await readIsStraightImageBitmapExact() || !isAlphaPossible(new System.Uint8Array(await blob.slice(0, 65536).arrayBuffer()))) {
		return System.createImageBitmap(blob, bitmapOptions);
	}
	const imageElement = new System.Image();
	const address = System.URL.createObjectURL(blob);
	try {
		imageElement.src = address;
		await imageElement.decode();
	}
	finally {
		System.URL.revokeObjectURL(address);
	}
	imageElement.close = () => {};
	fileColorElementSet.add(imageElement);
	return imageElement;
}

//==============================================================================
// 곧은 알파 ImageBitmap 을 믿을 수 있는지. (decodeStraightImage 를 쓰지 않고 스스로 갈래를 고르는 쪽이 본다)
//==============================================================================
/**
 * @returns { Promise<boolean> } 색이 파일 그대로면 true.
 */
export function isStraightImageBitmapExact() {
	return readIsStraightImageBitmapExact();
}

//==============================================================================
// decodeStraightImage 가 그림 요소로 돌려준 것인지.
//==============================================================================
/**
 * @param { any } source - 올릴 그림.
 * @returns { boolean } 그림 요소면 true.
 */
export function isFileColorElement(source) {
	return fileColorElementSet.has(source);
}

//==============================================================================
// 파일의 색 그대로 올리기. (decodeStraightImage 가 준 그림 요소면 ImageBitmap 을 올린 것과 같게 올리기 설정을 맞추고, 그 밖은 그냥 부른다)
// - ImageBitmap 은 올릴 때 알파 곱하기, 뒤집기, 색 프로필 설정을 보지 않지만 그림 요소는 본다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 올릴 컨텍스트.
 * @param { any } source - 올릴 그림.
 * @param { Function } upload - 올리는 함수.
 * @param { boolean } [isFlipped] - 위아래를 뒤집어 올리는지. (createImageBitmap 에 imageOrientation flipY 를 준 것)
 */
export function runWithFileColors(webGL2RenderingContext, source, upload, isFlipped = false) {
	if (!fileColorElementSet.has(source)) {
		upload();
		return;
	}
	const settingList = [
		[webGL2RenderingContext.UNPACK_COLORSPACE_CONVERSION_WEBGL, webGL2RenderingContext.NONE],
		[webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false],
		[webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped],
	];
	const previousList = settingList.map(([name]) => webGL2RenderingContext.getParameter(name));
	settingList.forEach(([name, value]) => webGL2RenderingContext.pixelStorei(name, value));
	try {
		upload();
	}
	finally {
		settingList.forEach(([name], index) => webGL2RenderingContext.pixelStorei(name, previousList[index]));
	}
}

//==============================================================================
// 그림을 곧은 알파의 RGBA 바이트로 읽기. (맨 윗줄부터)
// - 2D 캔버스는 알파를 곱해 담아 알파가 작은 화소의 색이 뭉개지고 0 이면 검정이 된다. 비치는 화소가 있는 그림만 텍스처로 올렸다가 되읽는다.
// - 컨텍스트의 상태는 앞의 값으로 돌려 놓는다. 컨텍스트를 잃었거나 텍스처의 한계보다 큰 그림이면 캔버스로 읽은 것을 준다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 되읽을 때 쓸 컨텍스트.
 * @param { any } source - ImageBitmap, 이미지, 캔버스.
 * @returns { { width: number, height: number, data: Uint8Array } } RGBA 그림.
 */
export function readStraightPixels(webGL2RenderingContext, source) {
	const width = source.width;
	const height = source.height;
	const canvas = new System.OffscreenCanvas(width, height);
	const canvasRenderingContext = canvas.getContext("2d", { willReadFrequently: true });
	canvasRenderingContext.drawImage(source, 0, 0);
	const image = { width: width, height: height, data: new System.Uint8Array(canvasRenderingContext.getImageData(0, 0, width, height).data.buffer) };
	let isOpaque = true;
	for (let offset = 3; isOpaque && offset < image.data.length; offset += 4) {
		isOpaque = image.data[offset] === 255;
	}
	if (isOpaque || webGL2RenderingContext.isContextLost() || System.Math.max(width, height) > webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_TEXTURE_SIZE)) {
		return image;
	}
	const settingList = [
		[webGL2RenderingContext.UNPACK_COLORSPACE_CONVERSION_WEBGL, webGL2RenderingContext.BROWSER_DEFAULT_WEBGL], [webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false], [webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false],
		[webGL2RenderingContext.UNPACK_ALIGNMENT, 4], [webGL2RenderingContext.UNPACK_ROW_LENGTH, 0], [webGL2RenderingContext.UNPACK_SKIP_ROWS, 0], [webGL2RenderingContext.UNPACK_SKIP_PIXELS, 0],
		[webGL2RenderingContext.PACK_ALIGNMENT, 4], [webGL2RenderingContext.PACK_ROW_LENGTH, 0], [webGL2RenderingContext.PACK_SKIP_ROWS, 0], [webGL2RenderingContext.PACK_SKIP_PIXELS, 0],
	];
	const previousList = settingList.map(([name]) => webGL2RenderingContext.getParameter(name));
	const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D);
	const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.READ_FRAMEBUFFER_BINDING);
	const previousUnpackBuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.PIXEL_UNPACK_BUFFER_BINDING);
	const previousPackBuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.PIXEL_PACK_BUFFER_BINDING);
	const texture = webGL2RenderingContext.createTexture();
	const framebuffer = webGL2RenderingContext.createFramebuffer();
	try {
		settingList.forEach(([name, value]) => webGL2RenderingContext.pixelStorei(name, value));
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.PIXEL_UNPACK_BUFFER, null);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.PIXEL_PACK_BUFFER, null);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		runWithFileColors(webGL2RenderingContext, source, () => webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, source));
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.READ_FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
		webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, image.data);
	}
	finally {
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, previousFramebuffer);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, previousTexture);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.PIXEL_UNPACK_BUFFER, previousUnpackBuffer);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.PIXEL_PACK_BUFFER, previousPackBuffer);
		settingList.forEach(([name], index) => webGL2RenderingContext.pixelStorei(name, previousList[index]));
		webGL2RenderingContext.deleteFramebuffer(framebuffer);
		webGL2RenderingContext.deleteTexture(texture);
	}
	return image;
}

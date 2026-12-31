//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 브라우저가 풀지 못하는 텍스처 그림(TGA, PSD)을 PNG 로 바꾸기. (안쪽용, FbxLoader 와 Scene3D 가 부른다, 러스트 판 src/graphics3d/textureimage.rs 와 같은 화소)
// - TGA: 색인, 트루컬러(15, 16, 24, 32 비트), 회색(8, 16 비트), 저마다 RLE 도. 32 비트의 알파가 모두 0 이면 알파를 쓰지 않는 파일로 보고 불투명으로 읽는다.
// - PSD: 합쳐 둔 그림만 읽는다. RGB, 회색, 색인의 8, 16 비트, RLE 도. 투명한 자리에 흰색을 섞어 둔 파일(포토샵)이면 걷어 낸다. CMYK 와 PSB 는 읽지 않는다.
// - TGA 에는 첫머리 표시가 없어, 머리의 칸이 모두 맞고 화소가 다 들어 있을 때만 TGA 로 본다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 두 엔진이 모두 푸는 그림의 첫머리. ([자리, 바이트])
const IMAGE_MAGIC_LIST = [
	[0, [0x89, 0x50, 0x4e, 0x47]], // PNG
	[0, [0xff, 0xd8, 0xff]], // JPEG
	[8, [0x57, 0x45, 0x42, 0x50]], // WebP
	[0, [0x47, 0x49, 0x46, 0x38]], // GIF
	[0, [0x42, 0x4d]], // BMP
];

const PSD_MAGIC = [0x38, 0x42, 0x50, 0x53];
const TGA_HEADER_SIZE = 18;
const PSD_HEADER_SIZE = 26;
const PSD_BLOCK_MARK = 0x3842494d; // "8BIM".
const PSD_BLOCK_MARK_64 = 0x38423634; // "8B64".
const PSD_LAYER_16_KEY = 0x4c723136; // "Lr16".
const MAXIMUM_SIZE = 30000; // 한 변의 한도. (PSD 의 한도)
const RUN_LENGTH_MAXIMUM = 128; // RLE 한 덩어리의 화소 수.
const MATTE_TOLERANCE = 2; // 흰색을 섞을 때의 반올림 차이.

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const STORED_BLOCK_SIZE = 65535; // 압축하지 않은 deflate 덩어리의 크기.
const ADLER_MODULUS = 65521;
const ADLER_BLOCK_SIZE = 5552; // 나머지를 미뤄도 32 비트를 넘지 않는 바이트 수.

const CRC_TABLE = System.Uint32Array.from({ length: 256 }, (value, index) => {
	let crc = index;
	for (let bit = 0; bit < 8; ++bit) {
		crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
	}
	return crc;
});


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 두 엔진이 모두 푸는 그림인지. (PNG, JPEG, WebP, GIF, BMP)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 그림 파일의 바이트.
 * @returns { boolean }
 */
export function isReadableImage(bytes) {
	return IMAGE_MAGIC_LIST.some(([offset, magic]) => magic.every((value, index) => bytes[offset + index] === value));
}

//==============================================================================
// TGA 와 PSD 를 PNG 로. (그 밖의 바이트와 읽지 못하는 것은 받은 그대로)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 그림 파일의 바이트.
 * @returns { Uint8Array }
 */
export function convertTextureImage(bytes) {
	if (isReadableImage(bytes)) {
		return bytes;
	}
	const image = PSD_MAGIC.every((value, index) => bytes[index] === value) ? decodePsd(bytes) : decodeTga(bytes);
	return image !== null ? encodePng(image) : bytes;
}

//==============================================================================
// TGA 풀기. (TGA 가 아니거나 읽지 못하면 null)
//==============================================================================
function decodeTga(bytes) {
	if (bytes.length <= TGA_HEADER_SIZE) {
		return null;
	}
	const view = new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const [identifierSize, colorMapType, imageType] = bytes;
	const colorMapFirst = view.getUint16(3, true);
	const colorMapLength = view.getUint16(5, true);
	const colorMapDepth = bytes[7];
	const width = view.getUint16(12, true);
	const height = view.getUint16(14, true);
	const depth = bytes[16];
	const descriptor = bytes[17];
	const kind = imageType & 7; // 1 색인, 2 트루컬러, 3 회색.
	const isRunLength = (imageType & 8) !== 0;
	const colorDepthList = [15, 16, 24, 32];
	const isKnownKind = (kind === 1 && colorMapType === 1 && depth === 8 && colorDepthList.includes(colorMapDepth)) || (kind === 2 && colorDepthList.includes(depth)) || (kind === 3 && (depth === 8 || depth === 16));
	if (colorMapType > 1 || imageType > 11 || !isKnownKind || width === 0 || height === 0 || width > MAXIMUM_SIZE || height > MAXIMUM_SIZE) {
		return null;
	}
	const colorMapStart = TGA_HEADER_SIZE + identifierSize;
	const colorMapEntrySize = colorMapType === 1 ? (colorMapDepth + 7) >> 3 : 0;
	const pixelStart = colorMapStart + colorMapLength * colorMapEntrySize;
	const pixelSize = (depth + 7) >> 3;
	const pixelCount = width * height;
	const source = readTgaPixels(bytes, pixelStart, pixelCount, pixelSize, isRunLength);
	if (source === null) {
		return null;
	}
	const pixels = new System.Uint8Array(pixelCount * 4);
	const isBottomFirst = (descriptor & 0x20) === 0;
	const isRightFirst = (descriptor & 0x10) !== 0;
	for (let y = 0; y < height; ++y) {
		for (let x = 0; x < width; ++x) {
			const sourceOffset = (y * width + x) * pixelSize;
			const offset = ((isBottomFirst ? height - 1 - y : y) * width + (isRightFirst ? width - 1 - x : x)) * 4;
			if (kind === 1) {
				const index = source[sourceOffset] - colorMapFirst;
				if (index < 0 || index >= colorMapLength) {
					return null;
				}
				writeTgaColor(pixels, offset, bytes, colorMapStart + index * colorMapEntrySize, colorMapEntrySize);
			}
			else if (kind === 2) {
				writeTgaColor(pixels, offset, source, sourceOffset, pixelSize);
			}
			else {
				pixels.fill(source[sourceOffset], offset, offset + 3);
				pixels[offset + 3] = pixelSize === 2 ? source[sourceOffset + 1] : 255;
			}
		}
	}
	clearUnusedAlpha(pixels);
	return { width: width, height: height, pixels: pixels };
}

//==============================================================================
// TGA 의 화소 바이트. (RLE 를 푼다, 모자라면 null)
//==============================================================================
function readTgaPixels(bytes, start, pixelCount, pixelSize, isRunLength) {
	const byteCount = pixelCount * pixelSize;
	const restSize = bytes.length - start;
	if (!isRunLength) {
		return restSize >= byteCount ? bytes.subarray(start, start + byteCount) : null;
	}
	// 가장 잘 눌려도 못 채울 크기면 메모리를 잡지 않는다.
	if (restSize <= 0 || pixelCount > restSize / (1 + pixelSize) * RUN_LENGTH_MAXIMUM) {
		return null;
	}
	const pixels = new System.Uint8Array(byteCount);
	let cursor = start;
	let offset = 0;
	while (offset < byteCount) {
		if (cursor >= bytes.length) {
			return null;
		}
		const head = bytes[cursor];
		const size = System.Math.min(((head & 0x7f) + 1) * pixelSize, byteCount - offset);
		const isRun = (head & 0x80) !== 0;
		const readSize = isRun ? pixelSize : size;
		++cursor;
		if (cursor + readSize > bytes.length) {
			return null;
		}
		for (let index = 0; index < size; ++index) {
			pixels[offset + index] = bytes[cursor + (isRun ? index % pixelSize : index)];
		}
		cursor += readSize;
		offset += size;
	}
	return pixels;
}

//==============================================================================
// TGA 의 색 하나. (BGR 차례, 두 바이트면 5 비트씩)
//==============================================================================
function writeTgaColor(pixels, offset, source, sourceOffset, size) {
	if (size === 2) {
		const value = source[sourceOffset] | (source[sourceOffset + 1] << 8);
		pixels[offset] = System.Math.floor(((value >> 10) & 31) * 255 / 31);
		pixels[offset + 1] = System.Math.floor(((value >> 5) & 31) * 255 / 31);
		pixels[offset + 2] = System.Math.floor((value & 31) * 255 / 31);
		pixels[offset + 3] = 255;
		return;
	}
	pixels[offset] = source[sourceOffset + 2];
	pixels[offset + 1] = source[sourceOffset + 1];
	pixels[offset + 2] = source[sourceOffset];
	pixels[offset + 3] = size === 4 ? source[sourceOffset + 3] : 255;
}

//==============================================================================
// 알파가 모두 0 이면 불투명으로. (알파를 쓰지 않는 32 비트 파일)
//==============================================================================
function clearUnusedAlpha(pixels) {
	for (let offset = 3; offset < pixels.length; offset += 4) {
		if (pixels[offset] !== 0) {
			return;
		}
	}
	for (let offset = 3; offset < pixels.length; offset += 4) {
		pixels[offset] = 255;
	}
}

//==============================================================================
// PSD 의 합쳐 둔 그림 풀기. (읽지 못하면 null)
//==============================================================================
function decodePsd(bytes) {
	if (bytes.length < PSD_HEADER_SIZE + 14) {
		return null;
	}
	const view = new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const version = view.getUint16(4);
	const channelCount = view.getUint16(12);
	const height = view.getUint32(14);
	const width = view.getUint32(18);
	const depth = view.getUint16(22);
	const mode = view.getUint16(24); // 1 회색, 2 색인, 3 RGB.
	const colorChannelCount = mode === 3 ? 3 : 1;
	if (version !== 1 || mode < 1 || mode > 3 || (depth !== 8 && (depth !== 16 || mode === 2)) || channelCount < colorChannelCount || width === 0 || height === 0 || width > MAXIMUM_SIZE || height > MAXIMUM_SIZE) {
		return null;
	}
	// 색 자료, 그림 정보, 레이어를 지난다.
	const paletteStart = PSD_HEADER_SIZE + 4;
	let cursor = PSD_HEADER_SIZE;
	let hasTransparency = false;
	for (let section = 0; section < 3; ++section) {
		if (cursor + 4 > bytes.length) {
			return null;
		}
		const size = view.getUint32(cursor);
		if ((section === 0 && mode === 2 && size !== 768) || cursor + 4 + size + 2 > bytes.length) {
			return null;
		}
		hasTransparency = section === 2 && hasPsdTransparency(view, cursor + 4, cursor + 4 + size);
		cursor += 4 + size;
	}
	const compression = view.getUint16(cursor);
	const sampleSize = depth >> 3;
	const readCount = System.Math.min(channelCount, mode === 2 ? 1 : colorChannelCount + 1);
	const planeList = readPsdPlanes(bytes, view, cursor + 2, compression, width * sampleSize, height, channelCount, readCount);
	if (planeList === null) {
		return null;
	}
	const pixels = new System.Uint8Array(width * height * 4);
	const alphaPlane = readCount > colorChannelCount ? planeList[colorChannelCount] : null;
	const isMatted = hasTransparency && alphaPlane !== null && isWhiteMatted(planeList.slice(0, colorChannelCount), alphaPlane, sampleSize);
	for (let index = 0; index < width * height; ++index) {
		const offset = index * 4;
		const alpha = alphaPlane !== null ? alphaPlane[index * sampleSize] : 255;
		for (let component = 0; component < 3; ++component) {
			let value = planeList[mode === 3 ? component : 0][index * sampleSize];
			if (mode === 2) {
				value = bytes[paletteStart + component * 256 + value];
			}
			else if (isMatted && alpha > 0 && alpha < 255) {
				// 합칠 때 섞인 흰색을 걷는다. (섞인 색 = 색 x 알파 + 흰색 x (1 - 알파))
				value = System.Math.max(0, System.Math.floor(((value - 255 + alpha) * 255 + (alpha >> 1)) / alpha));
			}
			pixels[offset + component] = value;
		}
		pixels[offset + 3] = alpha;
	}
	return { width: width, height: height, pixels: pixels };
}

//==============================================================================
// 색 다음의 채널이 합친 그림의 투명도인지. (레이어의 수가 음수면 그렇다, 16 비트 파일은 레이어를 뒤의 Lr16 칸에 적는다)
//==============================================================================
function hasPsdTransparency(view, start, end) {
	if (start + 6 > end) {
		return false;
	}
	const layerSize = view.getUint32(start);
	if (layerSize >= 2) {
		return view.getInt16(start + 4) < 0;
	}
	let cursor = start + 4 + layerSize;
	if (cursor + 4 > end) {
		return false;
	}
	cursor += 4 + view.getUint32(cursor); // 전체 마스크.
	while (cursor + 14 <= end && (view.getUint32(cursor) === PSD_BLOCK_MARK || view.getUint32(cursor) === PSD_BLOCK_MARK_64)) {
		if (view.getUint32(cursor + 4) === PSD_LAYER_16_KEY) {
			return view.getInt16(cursor + 12) < 0;
		}
		cursor += 12 + System.Math.ceil(view.getUint32(cursor + 8) / 4) * 4;
	}
	return false;
}

//==============================================================================
// 흰색을 섞어 합친 그림인지. (섞었으면 색은 255 - 알파보다 어두울 수 없다, 맥의 이미지 입출력은 섞지 않고 적는다)
//==============================================================================
function isWhiteMatted(colorPlaneList, alphaPlane, sampleSize) {
	for (const plane of colorPlaneList) {
		for (let index = 0; index < plane.length; index += sampleSize) {
			if (plane[index] + alphaPlane[index] < 255 - MATTE_TOLERANCE) {
				return false;
			}
		}
	}
	return true;
}

//==============================================================================
// PSD 의 채널들. (앞의 readCount 개만, 읽지 못하면 null)
//==============================================================================
function readPsdPlanes(bytes, view, start, compression, rowSize, height, channelCount, readCount) {
	const planeSize = rowSize * height;
	if (compression === 0) {
		return start + planeSize * readCount <= bytes.length ? System.Array.from({ length: readCount }, (value, channel) => bytes.subarray(start + channel * planeSize, start + (channel + 1) * planeSize)) : null;
	}
	let cursor = start + height * channelCount * 2;
	// 가장 잘 눌려도 못 채울 크기면 메모리를 잡지 않는다.
	if (compression !== 1 || cursor > bytes.length || planeSize * readCount > (bytes.length - cursor) / 2 * RUN_LENGTH_MAXIMUM) {
		return null;
	}
	const planeList = [];
	for (let channel = 0; channel < readCount; ++channel) {
		const plane = new System.Uint8Array(planeSize);
		for (let y = 0; y < height; ++y) {
			const end = cursor + view.getUint16(start + (channel * height + y) * 2);
			if (end > bytes.length || !readPackedRow(bytes, cursor, end, plane, y * rowSize, rowSize)) {
				return null;
			}
			cursor = end;
		}
		planeList.push(plane);
	}
	return planeList;
}

//==============================================================================
// PackBits 한 줄 풀기. (줄을 다 채웠는지 돌려준다)
//==============================================================================
function readPackedRow(bytes, start, end, plane, rowStart, rowSize) {
	let cursor = start;
	let offset = 0;
	while (offset < rowSize && cursor < end) {
		const head = bytes[cursor];
		++cursor;
		if (head === 128) {
			continue;
		}
		const isRun = head > 128;
		const size = System.Math.min(isRun ? 257 - head : head + 1, rowSize - offset);
		if (cursor + (isRun ? 1 : size) > end) {
			return false;
		}
		for (let index = 0; index < size; ++index) {
			plane[rowStart + offset + index] = bytes[cursor + (isRun ? 0 : index)];
		}
		cursor += isRun ? 1 : size;
		offset += size;
	}
	return offset === rowSize;
}

//==============================================================================
// PNG 로 적기. (누르지 않는다, 바로 다시 풀 것이라 빠른 쪽으로)
//==============================================================================
function encodePng({ width, height, pixels }) {
	let isOpaque = true;
	for (let offset = 3; offset < pixels.length && isOpaque; offset += 4) {
		isOpaque = pixels[offset] === 255;
	}
	const pixelSize = isOpaque ? 3 : 4;
	const rowSize = 1 + width * pixelSize;
	const rows = new System.Uint8Array(rowSize * height);
	for (let y = 0; y < height; ++y) {
		for (let x = 0; x < width; ++x) {
			for (let component = 0; component < pixelSize; ++component) {
				rows[y * rowSize + 1 + x * pixelSize + component] = pixels[(y * width + x) * 4 + component];
			}
		}
	}
	const blockCount = System.Math.ceil(rows.length / STORED_BLOCK_SIZE);
	const zlibSize = 2 + blockCount * 5 + rows.length + 4;
	const file = new System.Uint8Array(PNG_SIGNATURE.length + 12 * 3 + 13 + zlibSize);
	const view = new System.DataView(file.buffer);
	file.set(PNG_SIGNATURE);
	let cursor = PNG_SIGNATURE.length;
	const writeChunk = (type, size, writeBody) => {
		view.setUint32(cursor, size);
		file.set(System.Array.from(type, (character) => character.charCodeAt(0)), cursor + 4);
		writeBody(cursor + 8);
		view.setUint32(cursor + 8 + size, computeCrc(file, cursor + 4, cursor + 8 + size));
		cursor += 12 + size;
	};
	writeChunk("IHDR", 13, (start) => {
		view.setUint32(start, width);
		view.setUint32(start + 4, height);
		file.set([8, isOpaque ? 2 : 6, 0, 0, 0], start + 8);
	});
	writeChunk("IDAT", zlibSize, (start) => {
		file.set([0x78, 0x01], start);
		let offset = start + 2;
		for (let block = 0; block < blockCount; ++block) {
			const blockStart = block * STORED_BLOCK_SIZE;
			const size = System.Math.min(STORED_BLOCK_SIZE, rows.length - blockStart);
			file[offset] = block === blockCount - 1 ? 1 : 0;
			view.setUint16(offset + 1, size, true);
			view.setUint16(offset + 3, size ^ 0xffff, true);
			file.set(rows.subarray(blockStart, blockStart + size), offset + 5);
			offset += 5 + size;
		}
		view.setUint32(offset, computeAdler(rows));
	});
	writeChunk("IEND", 0, () => {});
	return file;
}

//==============================================================================
// CRC-32.
//==============================================================================
function computeCrc(bytes, start, end) {
	let crc = 0xffffffff;
	for (let index = start; index < end; ++index) {
		crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

//==============================================================================
// Adler-32.
//==============================================================================
function computeAdler(bytes) {
	let low = 1;
	let high = 0;
	for (let start = 0; start < bytes.length; start += ADLER_BLOCK_SIZE) {
		const end = System.Math.min(start + ADLER_BLOCK_SIZE, bytes.length);
		for (let index = start; index < end; ++index) {
			low += bytes[index];
			high += low;
		}
		low %= ADLER_MODULUS;
		high %= ADLER_MODULUS;
	}
	return ((high << 16) | low) >>> 0;
}

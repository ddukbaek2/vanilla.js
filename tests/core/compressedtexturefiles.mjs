//==============================================================================
// 압축 텍스처 시험의 작은 KTX2 파일 짓기. (compressedtexture.test.mjs 와 graphics3d/compressedtexturechrome.test.mjs 가 같이 쓴다)
// - 러스트 판 src/core/compressedtexturetests.rs 의 짓기 함수와 같은 바이트를 낸다.
// - 블록은 크로노스 Data Format Specification 1.3 의 셈대로 손으로 짓는다. (단색과 두 색)
//==============================================================================

// 꼴마다 [VkFormat UNORM, VkFormat SRGB, 데이터 꼴의 색 모델, 블록 너비, 블록 높이, 블록 바이트].
export const FORMAT_TABLE = {
	bc1Rgb: [131, 132, 128, 4, 4, 8],
	bc1Rgba: [133, 134, 128, 4, 4, 8],
	bc3: [137, 138, 130, 4, 4, 16],
	bc4: [139, 0, 131, 4, 4, 8],
	bc5: [141, 0, 132, 4, 4, 16],
	bc7: [145, 146, 134, 4, 4, 16],
	etc2Rgb8: [147, 148, 161, 4, 4, 8],
	etc2Rgb8a1: [149, 150, 161, 4, 4, 8],
	etc2Rgba8: [151, 152, 161, 4, 4, 16],
	astc4x4: [157, 158, 162, 4, 4, 16],
	astc5x4: [159, 160, 162, 5, 4, 16],
	astc5x5: [161, 162, 162, 5, 5, 16],
	astc6x5: [163, 164, 162, 6, 5, 16],
	astc6x6: [165, 166, 162, 6, 6, 16],
	astc8x5: [167, 168, 162, 8, 5, 16],
	astc8x6: [169, 170, 162, 8, 6, 16],
	astc8x8: [171, 172, 162, 8, 8, 16],
};

// 누르지 않은 꼴. (굽는 도구가 내는 HDR 라이트맵, 같은 칸)
export const UNCOMPRESSED_FORMAT_TABLE = {
	rgba16Float: [97, 0, 1, 1, 1, 8],
};

//==============================================================================
// KTX2 파일 하나. (단계는 작은 것부터 16 바이트에 맞춰 둔다)
// - fields 로 머리의 32 비트 칸을 바꾼다. ({ 바이트 자리: 값 }, 틀린 파일을 지을 때)
//==============================================================================
export function buildKtx2(format, width, height, levelBytesList, options = {}) {
	const formatValues = FORMAT_TABLE[format] ?? UNCOMPRESSED_FORMAT_TABLE[format];
	const isColorData = options.isColorData === true;
	const keyValueBytes = [];
	for (const [key, value] of Object.entries(options.keyValues ?? {})) {
		const entry = [...(key + "\0" + value + "\0")].map((character) => character.charCodeAt(0));
		keyValueBytes.push(entry.length & 255, entry.length >> 8, 0, 0, ...entry);
		while (keyValueBytes.length % 4 !== 0) {
			keyValueBytes.push(0);
		}
	}
	const descriptorOffset = 80 + levelBytesList.length * 24;
	const descriptorByteCount = 44;
	const keyValueOffset = descriptorOffset + descriptorByteCount;
	const storedList = levelBytesList.map((levelBytes) => options.scheme === 3 ? storeZlib(levelBytes) : levelBytes);
	const levelOffsetList = [];
	let endOffset = keyValueOffset + keyValueBytes.length;
	for (let level = levelBytesList.length - 1; level >= 0; --level) {
		endOffset = Math.ceil(endOffset / 16) * 16;
		levelOffsetList[level] = endOffset;
		endOffset += storedList[level].length;
	}
	const bytes = new Uint8Array(endOffset);
	const dataView = new DataView(bytes.buffer);
	bytes.set([0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]);
	const headerValues = [isColorData ? formatValues[1] : formatValues[0], 1, width, height, 0, 0, 1, levelBytesList.length, options.scheme ?? 0, descriptorOffset, descriptorByteCount, keyValueBytes.length > 0 ? keyValueOffset : 0, keyValueBytes.length];
	headerValues.forEach((value, index) => dataView.setUint32(12 + index * 4, value, true));
	levelBytesList.forEach((levelBytes, level) => {
		dataView.setUint32(80 + level * 24, levelOffsetList[level], true);
		dataView.setUint32(88 + level * 24, storedList[level].length, true);
		dataView.setUint32(96 + level * 24, levelBytes.length, true);
		bytes.set(storedList[level], levelOffsetList[level]);
	});
	// 데이터 꼴 설명. (기본 블록 하나, 표본 하나)
	dataView.setUint32(descriptorOffset, descriptorByteCount, true);
	dataView.setUint32(descriptorOffset + 8, 2 | (40 << 16), true);
	bytes.set([options.colorModel ?? formatValues[2], 1, isColorData ? 2 : 1, options.isAlphaPremultiplied === true ? 1 : 0, formatValues[3] - 1, formatValues[4] - 1, 0, 0, formatValues[5]], descriptorOffset + 12);
	bytes.set(keyValueBytes, keyValueOffset);
	for (const [offset, value] of Object.entries(options.fields ?? {})) {
		dataView.setUint32(Number(offset), value, true);
	}
	return bytes;
}

//==============================================================================
// 누르지 않고 담은 zlib. (RFC 1950 머리, RFC 1951 의 담기 블록 하나, 아들러 32)
//==============================================================================
export function storeZlib(bytes) {
	let low = 1;
	let high = 0;
	for (const byte of bytes) {
		low = (low + byte) % 65521;
		high = (high + low) % 65521;
	}
	return new Uint8Array([0x78, 0x01, 0x01, bytes.length & 255, bytes.length >> 8, ~bytes.length & 255, (~bytes.length >> 8) & 255, ...bytes, high >> 8, high & 255, low >> 8, low & 255]);
}

//==============================================================================
// 5, 6, 5 비트 색.
//==============================================================================
function packColor565(color) {
	return ((color[0] >> 3) << 11) | ((color[1] >> 2) << 5) | (color[2] >> 3);
}

//==============================================================================
// BC1 블록. (왼쪽 두 줄은 첫 색, 오른쪽 두 줄은 둘째 색, 첫 색의 565 값이 더 커야 네 색 꼴이다)
//==============================================================================
export function buildBc1Block(leftColor, rightColor = leftColor) {
	const first = packColor565(leftColor);
	const second = packColor565(rightColor);
	const isSolid = first === second;
	const endpoint = isSolid ? 0 : second;
	const rowBits = isSolid ? 0x00 : 0x50;
	return [first & 255, first >> 8, endpoint & 255, endpoint >> 8, rowBits, rowBits, rowBits, rowBits];
}

//==============================================================================
// 단색 블록. (BC1 은 565, ETC2 는 4 비트 x 17 + 2 로 반올림된 값이 나온다, 기대값은 readSolidColor)
//==============================================================================
export function buildSolidBlock(format, color) {
	if (format === "bc1Rgb" || format === "bc1Rgba") {
		return buildBc1Block(color);
	}
	if (format === "bc3") {
		return [color[3], 0, 0, 0, 0, 0, 0, 0, ...buildBc1Block(color)];
	}
	if (format === "bc4") {
		return [color[0], 0, 0, 0, 0, 0, 0, 0];
	}
	if (format === "bc5") {
		return [color[0], 0, 0, 0, 0, 0, 0, 0, color[1], 0, 0, 0, 0, 0, 0, 0];
	}
	if (format === "bc7") {
		// 꼴 6: 꼴 비트 일곱, R G B A 의 두 끝점이 7 비트씩, 끝점마다 P 비트, 번호 63 비트. (번호가 모두 0 이라 첫 끝점의 색이고, P 비트는 네 채널이 같이 쓴다)
		let bits = 1n << 6n;
		color.forEach((value, channel) => {
			bits |= BigInt(value >> 1) << BigInt(7 + channel * 14);
		});
		bits |= BigInt(color[0] & 1) << 63n;
		return Array.from({ length: 16 }, (_, index) => Number((bits >> BigInt(index * 8)) & 255n));
	}
	if (format.startsWith("etc2")) {
		// 저마다 꼴: 두 반쪽이 같은 4 비트 색이고 화소는 모두 표 0 의 +2 다. (RGB8A1 은 저마다 꼴이 없어 차이 꼴의 5 비트 색에 불투명 비트를 켠다)
		if (format === "etc2Rgb8a1") {
			return [(color[0] >> 3) << 3, (color[1] >> 3) << 3, (color[2] >> 3) << 3, 0x02, 0, 0, 0, 0];
		}
		const colorBytes = [...color.slice(0, 3).map((value) => (value >> 4) * 17), 0, 0, 0, 0, 0];
		// EAC 알파: 바탕값, 배 1 과 표 13, 화소 번호는 모두 4 (더하는 값 0).
		return format === "etc2Rgba8" ? [color[3], 0x1D, 0x92, 0x49, 0x24, 0x92, 0x49, 0x24, ...colorBytes] : colorBytes;
	}
	// ASTC 의 단색(void extent) 블록. (16 비트 UNORM 넷)
	return [0xFC, 0xFD, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, ...color.flatMap((value) => [value, value])];
}

//==============================================================================
// 단색 블록을 GPU 가 풀었을 때의 색. (R, G, B, A)
//==============================================================================
export function readSolidColor(format, color) {
	const expand565 = (values) => [((values[0] >> 3) * 255) / 31, ((values[1] >> 2) * 255) / 63, ((values[2] >> 3) * 255) / 31];
	if (format === "bc1Rgb" || format === "bc1Rgba") {
		return [...expand565(color), 255];
	}
	if (format === "bc3") {
		return [...expand565(color), color[3]];
	}
	if (format === "bc4") {
		return [color[0], 0, 0, 255];
	}
	if (format === "bc5") {
		return [color[0], color[1], 0, 255];
	}
	if (format === "etc2Rgb8a1") {
		return [...color.slice(0, 3).map((value) => ((value >> 3) << 3 | value >> 5) + 2), 255];
	}
	if (format.startsWith("etc2")) {
		return [...color.slice(0, 3).map((value) => (value >> 4) * 17 + 2), format === "etc2Rgba8" ? color[3] : 255];
	}
	return color;
}

//==============================================================================
// 한 단계를 같은 블록으로 채우기.
//==============================================================================
export function fillLevel(format, width, height, block) {
	const blockCount = Math.ceil(width / FORMAT_TABLE[format][3]) * Math.ceil(height / FORMAT_TABLE[format][4]);
	return new Uint8Array(Array.from({ length: blockCount }, () => block).flat());
}

//==============================================================================
// 단계마다 단색인 단계 목록. (색 목록의 수만큼 반씩 줄인다)
//==============================================================================
export function buildSolidLevels(format, width, height, colorList) {
	return colorList.map((color, level) => fillLevel(format, Math.max(1, width >> level), Math.max(1, height >> level), buildSolidBlock(format, color)));
}

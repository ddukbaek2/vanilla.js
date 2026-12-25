//==============================================================================
// 압축 텍스처(KTX2) 읽기 시험. (node tests/core/compressedtexture.test.mjs)
// - 러스트 판 src/core/compressedtexturetests.rs 의 읽기 시험과 같은 바이트, 같은 기준이다. (올려 그리는 것은 tests/graphics3d/compressedtexturechrome.test.mjs)
// - 크기, 단계, 색 공간, 방향, 알파 표시를 읽는다. 초압축 zlib 을 푼다.
// - 앞에서부터 자른 모든 길이와, 머리와 표의 바이트를 하나씩 바꾼 파일이 까닭 있는 오류로 끝난다. (다른 오류로 멎지 않는다)
// - 받지 않는 꼴(Basis, Zstandard, 배열, 큐브맵, 3D, 4 의 배수가 아닌 BC, 채널 바꾸기, 왼쪽 방향)을 까닭과 함께 거절한다.
//==============================================================================
import { CompressedTexture, CompressedTextureFormat } from "../../src/core/graphic/compressedtexture.js";
import { CompressedImage } from "../../src/core/graphic/compressedimage.js";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { buildKtx2, buildSolidLevels, FORMAT_TABLE, UNCOMPRESSED_FORMAT_TABLE } from "./compressedtexturefiles.mjs";

const RED = [255, 0, 0, 255];
const COLOR_LIST = [RED, [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255], RED];

//==============================================================================
// 읽기가 까닭을 담아 거절되는지.
//==============================================================================
async function checkRejected(bytes, messagePart, name) {
	let message = null;
	try {
		await CompressedTexture.createFromBytes(bytes);
	}
	catch (error) {
		message = error.message;
	}
	check(message !== null && message.startsWith("CompressedTexture: ") && message.includes(messagePart), name + ": " + message);
}

// 꼴의 이름과 수.
checkEqual(Object.keys(CompressedTextureFormat).join(","), [...Object.keys(FORMAT_TABLE), ...Object.keys(UNCOMPRESSED_FORMAT_TABLE)].join(","), "꼴 목록");
check(Object.entries(CompressedTextureFormat).every(([name, value]) => name === value), "꼴의 값은 이름과 같다");

// 단계 다섯의 BC1.
const levelBytesList = buildSolidLevels("bc1Rgb", 16, 8, COLOR_LIST);
const bytes = buildKtx2("bc1Rgb", 16, 8, levelBytesList, { isColorData: true, keyValues: { KTXorientation: "rd", KTXwriter: "test" } });
check(CompressedTexture.isCompressedTextureBytes(bytes) && !CompressedTexture.isCompressedTextureBytes(bytes.subarray(0, 11)) && !CompressedTexture.isCompressedTextureBytes(new Uint8Array(20)), "표식으로 가린다");
const texture = await CompressedTexture.createFromBytes(bytes);
checkEqual([texture.getFormat(), texture.getWidth(), texture.getHeight(), texture.getLevelCount(), texture.getByteCount()].join(), "bc1Rgb,16,8,5,104", "꼴, 크기, 단계, 바이트");
check(texture.isColorData() && !texture.isBottomUp() && !texture.isAlphaPremultiplied(), "색, 위 줄부터, 곧은 알파");
check(levelBytesList.every((levelBytes, level) => Buffer.compare(Buffer.from(levelBytes), Buffer.from(texture.getLevelBytes(level))) === 0), "단계의 바이트");
check(texture.getLevelBytes(5) === null && texture.getLevelBytes(-1) === null, "없는 단계는 null");

// 꼴마다 블록 크기로 셈한 바이트. (17 x 11, BC 는 16 x 12)
for (const [format, formatValues] of Object.entries(FORMAT_TABLE)) {
	const [width, height] = format.startsWith("bc") ? [16, 12] : [17, 11];
	const formatTexture = await CompressedTexture.createFromBytes(buildKtx2(format, width, height, buildSolidLevels(format, width, height, [RED, RED, RED])));
	const expectedByteCount = [0, 1, 2].reduce((sum, level) => sum + Math.ceil((width >> level) / formatValues[3]) * Math.ceil((height >> level) / formatValues[4]) * formatValues[5], 0);
	check(formatTexture.getFormat() === format && formatTexture.getByteCount() === expectedByteCount && !formatTexture.isColorData(), format + " 의 바이트 " + formatTexture.getByteCount());
}

// zlib.
const inflated = await CompressedTexture.createFromBytes(buildKtx2("bc1Rgb", 16, 8, levelBytesList, { scheme: 3 }));
check(levelBytesList.every((levelBytes, level) => Buffer.compare(Buffer.from(levelBytes), Buffer.from(inflated.getLevelBytes(level))) === 0), "zlib 을 푼 바이트");
const brokenZlib = buildKtx2("bc1Rgb", 16, 8, levelBytesList, { scheme: 3 });
brokenZlib[brokenZlib.length - 1] ^= 255;
await checkRejected(brokenZlib, "0 단계의 zlib 을 풀지 못했다", "깨진 zlib");

// 방향, 채널 바꾸기, 알파.
const bottomUp = await CompressedTexture.createFromBytes(buildKtx2("bc1Rgb", 4, 4, buildSolidLevels("bc1Rgb", 4, 4, [RED]), { keyValues: { KTXorientation: "ru" } }));
check(bottomUp.isBottomUp(), "아래 줄부터 든 파일");
const readImageError = (compressedTexture) => {
	try {
		compressedTexture.getImage();
		return "";
	}
	catch (error) {
		return error.message;
	}
};
check(readImageError(bottomUp).includes("아래 줄부터"), "아래 줄부터 든 파일은 2D 그림이 되지 않는다");
const straight = await CompressedTexture.createFromBytes(buildKtx2("bc3", 4, 4, buildSolidLevels("bc3", 4, 4, [RED])));
check(readImageError(straight).includes("곧은 알파"), "곧은 알파는 2D 그림이 되지 않는다");
straight.setAlphaPremultiplied(true);
check(straight.getImage() instanceof CompressedImage && straight.getImage() === straight.getImage() && straight.getImage().width === 4 && straight.getImage().getCompressedTexture() === straight, "바로잡으면 되고 늘 같은 그림이다");
const premultiplied = await CompressedTexture.createFromBytes(buildKtx2("bc7", 4, 4, buildSolidLevels("bc7", 4, 4, [RED]), { isAlphaPremultiplied: true }));
check(premultiplied.isAlphaPremultiplied() && readImageError(premultiplied) === "", "미리 곱한 알파 표시");
check(readImageError(texture) === "", "알파가 없는 꼴은 표시와 상관없다");
const identitySwizzle = await CompressedTexture.createFromBytes(buildKtx2("bc4", 4, 4, buildSolidLevels("bc4", 4, 4, [RED]), { keyValues: { KTXswizzle: "r001" } }));
// 누르지 않은 반 정밀도 실수. (BC 의 4 배수 규칙이 없고, 블록이 화소 하나다)
const halfFloats = new Uint16Array(3 * 2 * 4).map((value, index) => 0x3C00 + index);
const floatTexture = await CompressedTexture.createFromBytes(buildKtx2("rgba16Float", 3, 2, [new Uint8Array(halfFloats.buffer)]));
check(floatTexture.isUncompressed() && !texture.isUncompressed() && floatTexture.getWidth() === 3 && floatTexture.getByteCount() === 48 && !floatTexture.isColorData(), "반 정밀도 실수 꼴");
check(CompressedTexture.isFormatSupported(null, "rgba16Float"), "반 정밀도 실수는 확장 없이 받는다");
checkEqual(identitySwizzle.getFormat(), "bc4", "없는 채널만 적은 KTXswizzle 은 그대로다");

// 자른 파일. (모든 길이)
for (let byteCount = 0; byteCount < bytes.length; ++byteCount) {
	await checkRejected(bytes.subarray(0, byteCount), byteCount < 12 ? "KTX2 파일이 아니다" : "", byteCount + " 바이트로 자른 파일");
}
// 머리, 단계 표, 데이터 꼴 설명, 메타 자료의 바이트를 하나씩 바꾼 파일. (읽히거나 까닭 있는 오류)
for (let offset = 12; offset < 80 + 5 * 24 + 44 + 48; ++offset) {
	for (const value of [0, 1, 127, 255]) {
		const changedBytes = bytes.slice();
		changedBytes[offset] = value;
		try {
			await CompressedTexture.createFromBytes(changedBytes);
		}
		catch (error) {
			check(error.message.startsWith("CompressedTexture: "), offset + " 번째를 " + value + " 로 바꾼 파일: " + error.message);
		}
	}
}

// 틀린 값과 받지 않는 꼴. (머리의 자리: 꼴 12, 너비 20, 높이 24, 깊이 28, 층 32, 면 36, 단계 40, 초압축 44)
const buildChanged = (fields, options = {}) => buildKtx2("bc1Rgb", 16, 8, levelBytesList, { ...options, fields });
await checkRejected(new TextEncoder().encode("not a texture at all"), "KTX2 파일이 아니다", "다른 파일");
await checkRejected(buildChanged({ 96: 72 }), "0 단계의 크기가 틀렸다 (72 바이트, 맞는 값 64)", "틀린 단계 크기");
await checkRejected(buildChanged({ 88: 56 }), "0 단계의 크기가 틀렸다", "표와 다른 길이");
await checkRejected(buildChanged({ 80: 0x7FFFFFFF }), "0 단계가 잘렸다", "파일 밖의 단계");
await checkRejected(buildChanged({ 84: 0xFFFFFFFF }), "0 단계가 잘렸다", "아주 큰 자리");
await checkRejected(buildChanged({ 20: 32 }), "크기가 틀렸다", "너비와 맞지 않는 바이트");
await checkRejected(buildChanged({ 20: 0 }), "크기가 틀렸다 (0 x 8)", "너비 0");
await checkRejected(buildChanged({ 20: 18 }), "4 의 배수", "4 의 배수가 아닌 BC");
await checkRejected(buildChanged({ 40: 0 }), "단계 수가 틀렸다 (0, 많아야 5)", "단계 0");
await checkRejected(buildChanged({ 40: 6 }), "단계 수가 틀렸다 (6, 많아야 5)", "너무 많은 단계");
await checkRejected(buildChanged({ 28: 1 }), "3D, 배열, 큐브맵", "3D");
await checkRejected(buildChanged({ 32: 2 }), "3D, 배열, 큐브맵", "배열");
await checkRejected(buildChanged({ 36: 6 }), "3D, 배열, 큐브맵", "큐브맵");
await checkRejected(buildChanged({ 44: 1 }), "Basis Universal", "BasisLZ");
await checkRejected(buildChanged({ 44: 2 }), "Zstandard", "Zstandard");
await checkRejected(buildChanged({ 44: 9 }), "모르는 초압축이다 (9)", "모르는 초압축");
await checkRejected(buildChanged({ 12: 0 }, { colorModel: 166 }), "Basis Universal", "UASTC");
await checkRejected(buildChanged({ 12: 0 }, { colorModel: 163 }), "Basis Universal", "ETC1S");
await checkRejected(buildChanged({ 12: 143 }), "받지 않는 꼴이다 (VkFormat 143)", "BC6H");
await checkRejected(buildChanged({ 12: 37 }), "받지 않는 꼴이다 (VkFormat 37)", "누르지 않은 RGBA8");
await checkRejected(buildChanged({}, { keyValues: { KTXorientation: "ld" } }), "받지 않는 방향이다 (KTXorientation ld)", "왼쪽 방향");
await checkRejected(buildChanged({}, { keyValues: { KTXswizzle: "rrr1" } }), "채널 바꾸기는 받지 않는다 (KTXswizzle rrr1", "채널 바꾸기");
finish("압축 텍스처 읽기 시험");

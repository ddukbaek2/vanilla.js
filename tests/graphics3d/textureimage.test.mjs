//==============================================================================
// 브라우저가 풀지 못하는 텍스처 그림(TGA, PSD) 시험. (node tests/graphics3d/textureimage.test.mjs)
// - 러스트 판 짝: src/graphics3d/textureimage.rs 의 시험들. (같은 바이트의 파일과 같은 화소)
//==============================================================================
import zlib from "node:zlib";
import { convertModelTextureImage, convertTextureImage, isReadableImage } from "../../src/graphics3d/textureimage.js";
import { check, checkEqual, finish } from "../testcheck.mjs";

//==============================================================================
// PNG 를 [r, g, b, a] 의 글로. (엔진이 적은 거르지 않은 PNG 만, 덩어리의 CRC 도 본다)
//==============================================================================
function readPng(bytes) {
	const file = Buffer.from(bytes);
	check(isReadableImage(file), "PNG 의 첫머리");
	const chunkTable = {};
	for (let offset = 8; offset < file.length;) {
		const size = file.readUInt32BE(offset);
		const body = file.subarray(offset + 4, offset + 8 + size);
		checkEqual(file.readUInt32BE(offset + 8 + size), zlib.crc32(body), "덩어리의 CRC");
		chunkTable[body.toString("latin1", 0, 4)] = body.subarray(4);
		offset += 12 + size;
	}
	const width = chunkTable.IHDR.readUInt32BE(0);
	const height = chunkTable.IHDR.readUInt32BE(4);
	const pixelSize = chunkTable.IHDR[9] === 6 ? 4 : 3;
	const rows = zlib.inflateSync(chunkTable.IDAT);
	checkEqual(rows.length, (width * pixelSize + 1) * height, "화소의 바이트 수");
	const pixelList = [];
	for (let y = 0; y < height; ++y) {
		for (let x = 0; x < width; ++x) {
			const offset = y * (width * pixelSize + 1) + 1 + x * pixelSize;
			pixelList.push([...rows.subarray(offset, offset + pixelSize)].join(" "));
		}
	}
	return `${width}x${height} ${pixelList.join(", ")}`;
}

const createTga = ({ kind, width, height, depth, descriptor = 0x20, identifier = [], colorMap = [], colorMapFirst = 0, colorMapDepth = 0, body }) => new Uint8Array([
	identifier.length, colorMap.length > 0 ? 1 : 0, kind, colorMapFirst, 0, colorMapDepth > 0 ? colorMap.length / Math.ceil(colorMapDepth / 8) : 0, 0, colorMapDepth, 0, 0, 0, 0, width, 0, height, 0, depth, descriptor, ...identifier, ...colorMap, ...body,
]);

//==============================================================================
// TGA. (이름, 파일, 화소)
//==============================================================================
const ROW_LIST = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
for (const [name, file, expected] of [
	["24 비트, 위부터", { kind: 2, width: 2, height: 2, depth: 24, body: ROW_LIST }, "2x2 3 2 1, 6 5 4, 9 8 7, 12 11 10"],
	["24 비트, 아래부터", { kind: 2, width: 2, height: 2, depth: 24, descriptor: 0, identifier: [9, 9], body: ROW_LIST }, "2x2 9 8 7, 12 11 10, 3 2 1, 6 5 4"],
	["24 비트, 오른쪽부터", { kind: 2, width: 2, height: 2, depth: 24, descriptor: 0x30, body: ROW_LIST }, "2x2 6 5 4, 3 2 1, 12 11 10, 9 8 7"],
	["32 비트", { kind: 2, width: 2, height: 1, depth: 32, descriptor: 0x28, body: [1, 2, 3, 0, 5, 6, 7, 128] }, "2x1 3 2 1 0, 7 6 5 128"],
	["32 비트, 쓰지 않는 알파", { kind: 2, width: 2, height: 1, depth: 32, body: [1, 2, 3, 0, 5, 6, 7, 0] }, "2x1 3 2 1, 7 6 5"],
	["16 비트", { kind: 2, width: 2, height: 1, depth: 16, body: [0x1f, 0x7c, 0x10, 0x02] }, "2x1 255 0 255, 0 131 131"],
	["회색", { kind: 3, width: 3, height: 1, depth: 8, body: [0, 100, 255] }, "3x1 0 0 0, 100 100 100, 255 255 255"],
	["회색과 알파", { kind: 3, width: 2, height: 1, depth: 16, body: [10, 20, 30, 255] }, "2x1 10 10 10 20, 30 30 30 255"],
	["색인", { kind: 1, width: 3, height: 1, depth: 8, colorMap: [1, 2, 3, 4, 5, 6], colorMapFirst: 1, colorMapDepth: 24, body: [2, 1, 2] }, "3x1 6 5 4, 3 2 1, 6 5 4"],
	["RLE", { kind: 10, width: 3, height: 2, depth: 24, body: [0x83, 1, 2, 3, 0x01, 4, 5, 6, 7, 8, 9] }, "3x2 3 2 1, 3 2 1, 3 2 1, 3 2 1, 6 5 4, 9 8 7"],
	["색인의 RLE", { kind: 9, width: 4, height: 1, depth: 8, colorMap: [1, 2, 3, 4, 5, 6], colorMapDepth: 24, body: [0x82, 1, 0x00, 0] }, "4x1 6 5 4, 6 5 4, 6 5 4, 3 2 1"],
]) {
	checkEqual(readPng(convertTextureImage(createTga(file))), expected, `TGA ${name}`);
}

//==============================================================================
// PSD.
//==============================================================================
const createPsd = ({ version = 1, channelCount, width, height, depth = 8, mode = 3, colorData = [], layerCount = 0, blockData = null, compression = 0, body }) => {
	const head = Buffer.alloc(26);
	head.write("8BPS");
	head.writeUInt16BE(version, 4);
	head.writeUInt16BE(channelCount, 12);
	head.writeUInt32BE(height, 14);
	head.writeUInt32BE(width, 18);
	head.writeUInt16BE(depth, 22);
	head.writeUInt16BE(mode, 24);
	const colorSize = Buffer.alloc(4);
	colorSize.writeUInt32BE(colorData.length);
	if (blockData !== null) {
		// 레이어 정보와 전체 마스크를 비우고 뒤의 칸에 적은 파일.
		const layerData = Buffer.concat([Buffer.alloc(8), Buffer.from(blockData, "latin1")]);
		const middle = Buffer.alloc(8);
		middle.writeUInt32BE(layerData.length, 4);
		return new Uint8Array(Buffer.concat([head, colorSize, Buffer.from(colorData), middle, layerData, Buffer.from([0, compression]), Buffer.from(body)]));
	}
	const rest = Buffer.alloc(4 + 3 + 4 + 8 + 2);
	rest.writeUInt32BE(3, 0); // 그림 정보. (세 바이트)
	rest.writeUInt32BE(8, 7);
	rest.writeUInt32BE(4, 11);
	rest.writeInt16BE(layerCount, 15);
	rest.writeUInt16BE(compression, 19);
	return new Uint8Array(Buffer.concat([head, colorSize, Buffer.from(colorData), rest, Buffer.from(body)]));
};
const palette = Array.from({ length: 768 }, (value, index) => index < 256 ? index : (index < 512 ? 255 - (index - 256) : 7));
for (const [name, file, expected] of [
	["RGB", { channelCount: 3, width: 2, height: 1, body: [1, 2, 3, 4, 5, 6] }, "2x1 1 3 5, 2 4 6"],
	["알파 채널", { channelCount: 5, width: 2, height: 1, layerCount: 1, body: [1, 2, 3, 4, 5, 6, 128, 255, 9, 9] }, "2x1 1 3 5 128, 2 4 6 255"],
	["투명도", { channelCount: 4, width: 3, height: 1, layerCount: -1, body: [255, 10, 255, 127, 20, 255, 200, 30, 255, 128, 255, 0] }, "3x1 255 0 145 128, 10 20 30 255, 255 255 255 0"],
	["섞지 않은 투명도", { channelCount: 4, width: 2, height: 1, layerCount: -1, body: [10, 200, 20, 200, 30, 200, 128, 128] }, "2x1 10 20 30 128, 200 200 200 128"],
	["16 비트의 투명도", { channelCount: 4, width: 2, height: 1, depth: 16, blockData: "8BIMPatt\0\0\0\x01\0\0\0\x008BIMLr16\0\0\0\x02\xff\xff\0\0", body: [255, 255, 10, 0, 127, 255, 20, 0, 200, 0, 30, 0, 128, 0, 255, 255] }, "2x1 255 0 145 128, 10 20 30 255"],
	["16 비트의 알파 채널", { channelCount: 4, width: 2, height: 1, depth: 16, blockData: "8BIMLr16\0\0\0\x02\0\x01\0\0", body: [255, 255, 10, 0, 127, 255, 20, 0, 200, 0, 30, 0, 128, 0, 255, 255] }, "2x1 255 127 200 128, 10 20 30 255"],
	["회색 16 비트", { channelCount: 1, width: 2, height: 1, depth: 16, mode: 1, body: [10, 255, 20, 1] }, "2x1 10 10 10, 20 20 20"],
	["색인", { channelCount: 1, width: 2, height: 1, mode: 2, colorData: palette, body: [0, 200] }, "2x1 0 255 7, 200 55 7"],
	["RLE", { channelCount: 3, width: 4, height: 2, compression: 1, body: [0, 2, 0, 5, 0, 3, 0, 2, 0, 2, 0, 2, 0xfd, 1, 3, 2, 3, 4, 5, 0x80, 0xfd, 6, 0xfd, 7, 0xfd, 8, 0xfd, 9] }, "4x2 1 6 8, 1 6 8, 1 6 8, 1 6 8, 2 7 9, 3 7 9, 4 7 9, 5 7 9"],
]) {
	checkEqual(readPng(convertTextureImage(createPsd(file))), expected, `PSD ${name}`);
}

//==============================================================================
// 큰 그림. (압축하지 않은 덩어리가 여럿, Adler 는 inflateSync 가 본다)
//==============================================================================
{
	const body = Uint8Array.from({ length: 200 * 200 * 3 }, (value, index) => index * 7 % 251);
	const text = readPng(convertTextureImage(createTga({ kind: 2, width: 200, height: 200, depth: 24, body: body })));
	check(text.startsWith(`200x200 ${body[2]} ${body[1]} ${body[0]}, `) && text.endsWith(`${body.at(-1)} ${body.at(-2)} ${body.at(-3)}`), "큰 그림의 처음과 끝");
}

//==============================================================================
// 읽지 못하는 것은 받은 그대로. (멈추거나 메모리를 크게 잡지 않는다)
//==============================================================================
const trueColor = { kind: 2, width: 2, height: 2, depth: 24, body: ROW_LIST };
for (const [name, bytes] of [
	["빈 파일", new Uint8Array(0)],
	["글", new TextEncoder().encode("hello, this is not an image file")],
	["PNG", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0])],
	["모자란 TGA", createTga({ ...trueColor, body: ROW_LIST.slice(1) })],
	["모르는 종류의 TGA", createTga({ ...trueColor, kind: 4 })],
	["색인 밖의 TGA", createTga({ kind: 1, width: 1, height: 1, depth: 8, colorMap: [1, 2, 3], colorMapDepth: 24, body: [1] })],
	["끊긴 RLE 의 TGA", createTga({ ...trueColor, kind: 10, body: [0x81, 1, 2, 3, 0x81, 1] })],
	["크기만 큰 RLE 의 TGA", new Uint8Array([0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x30, 0x75, 0x30, 0x75, 24, 0, 0xff, 1, 2, 3])],
	["CMYK 의 PSD", createPsd({ channelCount: 4, width: 1, height: 1, mode: 4, body: [1, 2, 3, 4] })],
	["PSB", createPsd({ version: 2, channelCount: 3, width: 1, height: 1, body: [1, 2, 3] })],
	["모자란 PSD", createPsd({ channelCount: 3, width: 2, height: 1, body: [1, 2, 3] })],
	["크기만 큰 PSD", createPsd({ channelCount: 3, width: 30000, height: 30000, compression: 1, body: new Uint8Array(180000) })],
	["끊긴 RLE 의 PSD", createPsd({ channelCount: 3, width: 4, height: 1, compression: 1, body: [0, 1, 0, 2, 0, 2, 0xfd, 1, 0xfd, 1] })],
]) {
	check(convertTextureImage(bytes) === bytes, `${name} 은(는) 그대로`);
}

//==============================================================================
// 화소가 한도(16384 x 8192)를 넘으면 까닭을 알린다. (크기만 크고 내용이 모자라면 깨진 파일이라 그대로)
//==============================================================================
const createLargeTga = (packetCount) => {
	const bytes = new Uint8Array(18 + packetCount * 2);
	bytes.set([0, 0, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x40, 1, 0x20, 8, 0]); // 16384 x 8193, 한 덩어리가 128 화소.
	for (let offset = 18; offset < bytes.length; offset += 2) {
		bytes[offset] = 0xff;
	}
	return bytes;
};
const createLargePsd = (size) => {
	const body = new Uint8Array(8193 * (2 + 256));
	for (let y = 0; y < 8193; ++y) {
		body.set([size >> 8, size & 255], y * 2);
	}
	return createPsd({ channelCount: 1, width: 16384, height: 8193, mode: 1, compression: 1, body: body });
};
for (const [name, bytes] of [["TGA", createLargeTga(128 * 8193)], ["PSD", createLargePsd(256)]]) {
	let message = "";
	try {
		convertTextureImage(bytes);
	}
	catch (error) {
		message = error.message;
	}
	checkEqual(message, "그림이 너무 크다. (16384 x 8193, 화소 134217728 개까지 읽는다)", `너무 큰 ${name}`);
	check(convertModelTextureImage(bytes) === bytes, `모형에 든 너무 큰 ${name} 은(는) 그대로`);
}
for (const [name, bytes] of [["TGA", createLargeTga(128 * 8193 - 1)], ["PSD", createLargePsd(255)]]) {
	check(convertTextureImage(bytes) === bytes, `내용이 모자란 큰 ${name} 은(는) 그대로`);
}

//==============================================================================
// 줄을 넘는 RLE 덩어리와 아래부터 적은 줄. (줄마다 읽을 자리를 따로 찾는다)
//==============================================================================
checkEqual(readPng(convertTextureImage(createTga({ kind: 11, width: 3, height: 3, depth: 8, descriptor: 0, body: [0x83, 1, 0x03, 2, 3, 4, 5, 0x80, 6] }))), "3x3 4 4 4, 5 5 5, 6 6 6, 1 1 1, 2 2 2, 3 3 3, 1 1 1, 1 1 1, 1 1 1", "줄을 넘는 덩어리");

finish("TGA 와 PSD 그림");

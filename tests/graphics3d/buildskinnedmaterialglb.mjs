//==============================================================================
// 스킨 모형의 재질 칸 시험의 GLB 짓기. (node tests/graphics3d/buildskinnedmaterialglb.mjs)
// - tests/graphics3d/testdata/skinnedmaterial.glb 와 skinnedmaterialplain.glb 를 쓴다. 러스트 판은 같은 파일을 tests/assets 에 둔다. (두 엔진 시험이 같은 바이트를 읽는다)
// - 든 것: 0.8 x 0.8 판 열여섯. (가로 네 칸, 세로 네 칸, 칸 사이 1, 왼쪽 위부터) 판마다 glTF 2.0 재질의 doubleSided, alphaMode, alphaCutoff, 바탕색의 알파, 꼭짓점 색 COLOR_0 이 다르다.
// - plain 은 같은 판에서 그 칸들만 뺀 것이다. 스킨 모형 렌더러(SkinnedModelRenderer, HumanSkinRenderer)의 화면이 두 파일에서 같은지 본다.
// - 그림은 64 x 1 이다. 판이 화면에서 32 화소면 밉 1 단계의 텍셀 하나가 화소 하나라 경계가 화소 줄에 떨어진다.
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import zlib from "node:zlib";

const outputDirectory = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "testdata");

//==============================================================================
// PNG 의 CRC-32.
//==============================================================================
function readCrc32(bytes) {
	let value = 0xffffffff;
	for (const byte of bytes) {
		value ^= byte;
		for (let bitIndex = 0; bitIndex < 8; ++bitIndex) {
			value = (value & 1) !== 0 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
		}
	}
	return (value ^ 0xffffffff) >>> 0;
}

//==============================================================================
// RGBA8 PNG 짓기.
//==============================================================================
function createPng(width, height, pixels) {
	const createChunk = (type, data) => {
		const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
		const chunk = Buffer.alloc(body.length + 8);
		chunk.writeUInt32BE(data.length, 0);
		body.copy(chunk, 4);
		chunk.writeUInt32BE(readCrc32(body), body.length + 4);
		return chunk;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 6, 0, 0, 0], 8);
	const rowList = [];
	for (let row = 0; row < height; ++row) {
		rowList.push(Buffer.from([0]), Buffer.from(pixels.slice(row * width * 4, (row + 1) * width * 4)));
	}
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), createChunk("IHDR", header), createChunk("IDAT", zlib.deflateSync(Buffer.concat(rowList), { level: 9 })), createChunk("IEND", Buffer.alloc(0))]);
}

//==============================================================================
// GLB 하나 짓기. (isPlain 이면 양면, 알파, 꼭짓점 색 칸을 뺀다)
//==============================================================================
function buildGlb(isPlain) {
	const binaryList = [];
	let binaryLength = 0;
	const json = { asset: { version: "2.0", generator: "vanilla.js tests/graphics3d/buildskinnedmaterialglb.mjs" }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], skins: [], materials: [], textures: [], images: [], accessors: [], bufferViews: [], buffers: [] };
	const pushView = (bytes) => {
		const padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4);
		bytes.copy(padded);
		json.bufferViews.push({ buffer: 0, byteOffset: binaryLength, byteLength: bytes.length });
		binaryList.push(padded);
		binaryLength += padded.length;
		return json.bufferViews.length - 1;
	};
	const pushAccessor = (array, componentType, type, isNormalized = false) => {
		const componentCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
		const accessor = { bufferView: pushView(Buffer.from(array.buffer, array.byteOffset, array.byteLength)), componentType, count: array.length / componentCount, type };
		if (isNormalized) {
			accessor.normalized = true;
		}
		json.accessors.push(accessor);
		return json.accessors.length - 1;
	};
	// 그림 둘. (알파가 왼쪽 반 0, 오른쪽 반 255 인 것과, 넷으로 나눠 0, 128, 192, 255 인 것)
	for (const alphaList of [[0, 0, 255, 255], [0, 128, 192, 255]]) {
		const pixels = [];
		for (let column = 0; column < 64; ++column) {
			pixels.push(255, 255, 255, alphaList[column >> 4]);
		}
		json.images.push({ bufferView: pushView(createPng(64, 1, pixels)), mimeType: "image/png" });
		json.textures.push({ source: json.images.length - 1 });
	}
	const halfTexture = { index: 0 };
	const stepTexture = { index: 1 };
	// 판마다의 꼴. ({ name, material, isBack, scale, colors, hasNormal, isSkinned }, colors 는 [배열, 형식 번호, 접근자 꼴])
	const orange = [1, 0.5, 0.25];
	const createColors = (colorList, ArrayConstructor, componentType, type) => [new ArrayConstructor(colorList.flat()), componentType, type];
	const plateList = [
		{ name: "Opaque", material: { pbrMetallicRoughness: { baseColorFactor: [...orange, 0.25], baseColorTexture: halfTexture } } },
		{ name: "Mask", material: { alphaMode: "MASK", pbrMetallicRoughness: { baseColorFactor: [...orange, 1], baseColorTexture: halfTexture } } },
		{ name: "MaskFactor", material: { alphaMode: "MASK", alphaCutoff: 0.3, pbrMetallicRoughness: { baseColorFactor: [...orange, 0.5], baseColorTexture: stepTexture } } },
		{ name: "MaskAll", material: { alphaMode: "MASK", alphaCutoff: 1.5, pbrMetallicRoughness: { baseColorFactor: [...orange, 1] } } },
		{ name: "MaskZero", material: { alphaMode: "MASK", alphaCutoff: 0, pbrMetallicRoughness: { baseColorFactor: [...orange, 0.5], baseColorTexture: halfTexture } } },
		{ name: "Blend", material: { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [...orange, 0.5] } } },
		{ name: "DoubleBack", isBack: true, material: { doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [...orange, 1] } } },
		{ name: "SingleBack", isBack: true, material: { pbrMetallicRoughness: { baseColorFactor: [...orange, 1] } } },
		{ name: "MirrorNode", scale: [-1, 1, 1], material: { pbrMetallicRoughness: { baseColorFactor: [...orange, 1] } } },
		{ name: "ColorOpaque", colors: createColors([[0, 0, 0, 0], [1, 1, 1, 0], [1, 1, 1, 0], [0, 0, 0, 0]], Float32Array, 5126, "VEC4"), material: { pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } } },
		{ name: "ColorMask", colors: createColors([[255, 255, 255, 0], [255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 0]], Uint8Array, 5121, "VEC4"), material: { alphaMode: "MASK", pbrMetallicRoughness: { baseColorFactor: [...orange, 1] } } },
		{ name: "ColorShort", colors: createColors([[65535, 32768, 0], [65535, 32768, 0], [65535, 32768, 0], [65535, 32768, 0]], Uint16Array, 5123, "VEC3"), material: { pbrMetallicRoughness: { baseColorFactor: [0.5, 1, 1, 1] } } },
		{ name: "NoMaterial", isBack: true, material: null },
		{ name: "ColorBlend", colors: createColors([[1, 1, 1, 0], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 0]], Float32Array, 5126, "VEC4"), material: { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [...orange, 1] } } },
		{ name: "ColorFlat", hasNormal: false, colors: createColors([[1, 0, 0, 1], [0, 1, 0, 1], [0, 1, 0, 1], [1, 0, 0, 1]], Float32Array, 5126, "VEC4"), material: { pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } } },
		{ name: "MirrorSkin", isSkinned: true, material: { pbrMetallicRoughness: { baseColorFactor: [...orange, 1] } } },
	];
	plateList.forEach((plate, plateIndex) => {
		const normalZ = plate.isBack === true ? -1 : 1;
		const attributes = { POSITION: pushAccessor(new Float32Array([-0.4, -0.4, 0, 0.4, -0.4, 0, 0.4, 0.4, 0, -0.4, 0.4, 0]), 5126, "VEC3") };
		json.accessors[attributes.POSITION].min = [-0.4, -0.4, 0].map(Math.fround);
		json.accessors[attributes.POSITION].max = [0.4, 0.4, 0].map(Math.fround);
		if (plate.hasNormal !== false) {
			attributes.NORMAL = pushAccessor(new Float32Array([0, 0, normalZ, 0, 0, normalZ, 0, 0, normalZ, 0, 0, normalZ]), 5126, "VEC3");
		}
		attributes.TEXCOORD_0 = pushAccessor(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 5126, "VEC2");
		if (plate.colors !== undefined && !isPlain) {
			attributes.COLOR_0 = pushAccessor(...plate.colors, plate.colors[1] !== 5126);
		}
		const primitive = { attributes, indices: pushAccessor(new Uint16Array(plate.isBack === true ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]), 5123, "SCALAR") };
		if (plate.material !== null) {
			const material = structuredClone(plate.material);
			material.pbrMetallicRoughness.metallicFactor = 0;
			material.pbrMetallicRoughness.roughnessFactor = 1;
			if (isPlain) {
				delete material.alphaMode;
				delete material.alphaCutoff;
				delete material.doubleSided;
				material.pbrMetallicRoughness.baseColorFactor[3] = 1;
			}
			json.materials.push(Object.assign({ name: plate.name }, material));
			primitive.material = json.materials.length - 1;
		}
		const node = { name: plate.name, mesh: plateIndex, translation: [plateIndex % 4 - 1.5, 1.5 - Math.floor(plateIndex / 4), 0] };
		if (plate.scale !== undefined) {
			node.scale = plate.scale;
		}
		if (plate.isSkinned === true) {
			// 관절 하나의 스킨. (관절 노드가 가로로 뒤집는다, 스킨 메시의 노드 변환은 명세대로 쓰지 않는다)
			attributes.JOINTS_0 = pushAccessor(new Uint8Array(16), 5121, "VEC4");
			attributes.WEIGHTS_0 = pushAccessor(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 5126, "VEC4");
			const jointTranslation = node.translation;
			delete node.translation;
			node.skin = 0;
			json.skins.push({ joints: [plateList.length], inverseBindMatrices: pushAccessor(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 5126, "MAT4") });
			json.jointNode = { name: "MirrorJoint", translation: jointTranslation, scale: [-1, 1, 1] };
		}
		json.meshes.push({ name: plate.name + "Mesh", primitives: [primitive] });
		json.nodes.push(node);
	});
	json.nodes.push(json.jointNode);
	delete json.jointNode;
	json.scenes[0].nodes = json.nodes.map((node, nodeIndex) => nodeIndex);
	json.buffers.push({ byteLength: binaryLength });
	let jsonBytes = Buffer.from(JSON.stringify(json), "utf8");
	jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc((4 - jsonBytes.length % 4) % 4, 0x20)]);
	const header = Buffer.alloc(20);
	[0x46546c67, 2, 28 + jsonBytes.length + binaryLength, jsonBytes.length, 0x4e4f534a].forEach((value, index) => header.writeUInt32LE(value, index * 4));
	const binaryHeader = Buffer.alloc(8);
	binaryHeader.writeUInt32LE(binaryLength, 0);
	binaryHeader.writeUInt32LE(0x004e4942, 4);
	return Buffer.concat([header, jsonBytes, binaryHeader, ...binaryList]);
}

for (const [fileName, isPlain] of [["skinnedmaterial.glb", false], ["skinnedmaterialplain.glb", true]]) {
	const outputPath = path.join(outputDirectory, fileName);
	fs.writeFileSync(outputPath, buildGlb(isPlain));
	console.log(outputPath + " " + fs.statSync(outputPath).size + " 바이트");
}

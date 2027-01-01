//==============================================================================
// 시험용 이진 FBX 짓기. (node 에서만, 파일로 두지 않고 그때 짓는다)
// - 몸 상자(가로 0.6, 세로 1, 깊이 0.4 미터, 바닥이 0)와 그 자식인 팔 상자(+X 쪽으로 0.5 미터). 둘 다 스킨이 없는 메시이고, 팔은 3ds Max 의 Geometric 이동으로 어깨에서 밀려 있다.
// - 재질 셋: 몸의 앞면은 그림(위 절반 빨강, 아래 절반 파랑), 몸의 나머지는 초록, 팔은 노랑. 몸은 메시 하나에 재질이 둘이다.
// - 클립 "Swing": 팔이 1 초에 걸쳐 월드의 Z 축으로 90 도 든다. 채널이 없는 빈 스택 "Take 001" 도 있다.
// - 단위와 축을 바꿔 지어도 월드의 모습은 같다. (자리, 노멀, 이동, 회전축을 파일의 좌표로 옮겨 적는다)
//==============================================================================
import zlib from "node:zlib";

export const FBX_SECOND = 46186158000n;

//==============================================================================
// 프로퍼티와 노드 적기. (7.4 형식, 32 비트 오프셋)
//==============================================================================
export const writeLong = (value) => {
	const buffer = Buffer.alloc(9);
	buffer.write("L");
	buffer.writeBigInt64LE(BigInt(value), 1);
	return buffer;
};
export const writeDouble = (value) => {
	const buffer = Buffer.alloc(9);
	buffer.write("D");
	buffer.writeDoubleLE(value, 1);
	return buffer;
};
export const writeInteger = (value) => {
	const buffer = Buffer.alloc(5);
	buffer.write("I");
	buffer.writeInt32LE(value, 1);
	return buffer;
};
const writeBlock = (typeCode, bytes) => {
	const head = Buffer.alloc(5);
	head.write(typeCode);
	head.writeUInt32LE(bytes.length, 1);
	return Buffer.concat([head, bytes]);
};
export const writeText = (value) => writeBlock("S", Buffer.from(value));
export const writeArray = (typeCode, typedArray) => {
	const head = Buffer.alloc(13);
	head.write(typeCode);
	head.writeUInt32LE(typedArray.length, 1);
	head.writeUInt32LE(0, 5);
	head.writeUInt32LE(typedArray.byteLength, 9);
	return Buffer.concat([head, Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength)]);
};
export const createNode = (name, propertyList = [], children = []) => ({ name, propertyList, children });
export const createPropertyRecord = (name, type, valueList) => createNode("P", [writeText(name), writeText(type), writeText(""), writeText("A"), ...valueList]);
export const createVectorRecord = (name, vector) => createPropertyRecord(name, name, vector.map(writeDouble));

function encodeNode(node, startOffset) {
	const propertyBytes = Buffer.concat(node.propertyList);
	const headerLength = 13 + node.name.length;
	const childBytesList = [];
	let offset = startOffset + headerLength + propertyBytes.length;
	for (const child of node.children) {
		const childBytes = encodeNode(child, offset);
		childBytesList.push(childBytes);
		offset += childBytes.length;
	}
	if (node.children.length > 0) {
		childBytesList.push(Buffer.alloc(13));
		offset += 13;
	}
	const header = Buffer.alloc(headerLength);
	header.writeUInt32LE(offset, 0);
	header.writeUInt32LE(node.propertyList.length, 4);
	header.writeUInt32LE(propertyBytes.length, 8);
	header.writeUInt8(node.name.length, 12);
	header.write(node.name, 13);
	return Buffer.concat([header, propertyBytes, ...childBytesList]);
}

//==============================================================================
// 최상위 노드들을 파일로.
//==============================================================================
export function encodeFbx(topNodeList) {
	const version = Buffer.alloc(4);
	version.writeUInt32LE(7400);
	const partList = [Buffer.from("Kaydara FBX Binary  \u0000\u001a\u0000"), version];
	let offset = 27;
	for (const node of topNodeList) {
		const bytes = encodeNode(node, offset);
		partList.push(bytes);
		offset += bytes.length;
	}
	return Buffer.concat([...partList, Buffer.alloc(13), Buffer.alloc(176)]);
}

//==============================================================================
// 커넥션 목록의 노드. ([종류, 보내는 id, 받는 id, 프로퍼티 이름])
//==============================================================================
export function createConnectionsNode(connectionList) {
	return createNode("Connections", [], connectionList.map(([type, sourceId, targetId, propertyName]) => createNode("C", [writeText(type), writeLong(sourceId), writeLong(targetId), ...(propertyName !== undefined ? [writeText(propertyName)] : [])])));
}

//==============================================================================
// 그림 하나. (8 x 8 PNG, 위 절반 빨강, 아래 절반 파랑)
//==============================================================================
export function createPatternPng() {
	const rows = Buffer.alloc((8 * 3 + 1) * 8);
	for (let y = 0; y < 8; ++y) {
		for (let x = 0; x < 8; ++x) {
			rows.set(y < 4 ? [230, 20, 20] : [20, 20, 230], y * 25 + 1 + x * 3);
		}
	}
	const createChunk = (type, data) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const chunk = Buffer.alloc(body.length + 8);
		chunk.writeUInt32BE(data.length, 0);
		body.copy(chunk, 4);
		chunk.writeUInt32BE(zlib.crc32(body), body.length + 4);
		return chunk;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(8, 0);
	header.writeUInt32BE(8, 4);
	header.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), createChunk("IHDR", header), createChunk("IDAT", zlib.deflateSync(rows)), createChunk("IEND", Buffer.alloc(0))]);
}

//==============================================================================
// 같은 그림의 TGA. (24 비트, 아래 줄부터)
//==============================================================================
export function createPatternTga() {
	const header = [0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 8, 0, 24, 0];
	return Buffer.from([...header, ...Array.from({ length: 64 }, (value, index) => index < 32 ? [230, 20, 20] : [20, 20, 230]).flat()]);
}

//==============================================================================
// 상자 지오메트리. (면마다 네모 하나, 면의 UV 는 아래가 V 0, 면의 재질 번호는 materialIndexList)
//==============================================================================
function createBoxNode(id, center, size, materialIndexList, toFileDirection, unitsPerMeter) {
	const faceList = [[[0, 0, 1], [1, 0, 0]], [[0, 0, -1], [-1, 0, 0]], [[1, 0, 0], [0, 0, -1]], [[-1, 0, 0], [0, 0, 1]], [[0, 1, 0], [1, 0, 0]], [[0, -1, 0], [1, 0, 0]]];
	const positionList = [];
	const normalList = [];
	const uvList = [];
	const indexList = [];
	faceList.forEach(([normal, right], faceIndex) => {
		const up = [normal[1] * right[2] - normal[2] * right[1], normal[2] * right[0] - normal[0] * right[2], normal[0] * right[1] - normal[1] * right[0]];
		[[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([horizontal, vertical], cornerIndex) => {
			const corner = [0, 1, 2].map((axis) => center[axis] + (normal[axis] + right[axis] * horizontal + up[axis] * vertical) * size[axis] / 2);
			positionList.push(...toFileDirection(corner).map((value) => value * unitsPerMeter));
			normalList.push(...toFileDirection(normal));
			uvList.push((horizontal + 1) / 2, (vertical + 1) / 2);
			const vertexIndex = faceIndex * 4 + cornerIndex;
			indexList.push(cornerIndex === 3 ? -vertexIndex - 1 : vertexIndex);
		});
	});
	const createLayer = (name, mapping, reference, children) => createNode(name, [writeInteger(0)], [createNode("MappingInformationType", [writeText(mapping)]), createNode("ReferenceInformationType", [writeText(reference)]), ...children]);
	return createNode("Geometry", [writeLong(id), writeText("Box\u0000\u0001Geometry"), writeText("Mesh")], [
		createNode("Vertices", [writeArray("d", new Float64Array(positionList))]),
		createNode("PolygonVertexIndex", [writeArray("i", new Int32Array(indexList))]),
		createLayer("LayerElementNormal", "ByPolygonVertex", "Direct", [createNode("Normals", [writeArray("d", new Float64Array(normalList))])]),
		createLayer("LayerElementUV", "ByPolygonVertex", "Direct", [createNode("UV", [writeArray("d", new Float64Array(uvList))])]),
		createLayer("LayerElementMaterial", "ByPolygon", "IndexToDirect", [createNode("Materials", [writeArray("i", new Int32Array(materialIndexList))])]),
	]);
}

//==============================================================================
// FBX 짓기.
//==============================================================================
/**
 * @param { object } [options] - 파일의 꼴.
 * @param { number | null } [options.unitScaleFactor] - 단위 하나의 센티미터. (null 이면 적지 않는다, 1 과 같다)
 * @param { Array<number> } [options.up] - 위쪽 축. (Z 위면 [0, 0, 1])
 * @param { Array<number> } [options.front] - 앞쪽 축. (Z 위면 흔히 [0, -1, 0])
 * @param { Buffer | null } [options.imageBytes] - 파일에 넣을 그림. (null 이면 바깥 파일이다)
 * @param { string } [options.imageFileName] - 저장한 기계의 그림 경로.
 * @param { string } [options.imageRelativeName] - 상대 경로.
 * @param { object[] } [options.armRecordList] - 팔의 Properties70 에 더 적을 칸.
 * @param { boolean } [options.hasMesh] - false 면 메시 없이 노드와 클립만.
 * @returns { Buffer } 이진 FBX.
 */
export function createTestFbx({ unitScaleFactor = 1, up = [0, 1, 0], front = [0, 0, 1], imageBytes = null, imageFileName = "C:\\work\\textures\\pattern.png", imageRelativeName = "textures\\pattern.png", armRecordList = [], hasMesh = true } = {}) {
	const unitsPerMeter = 100 / (unitScaleFactor ?? 1);
	const right = [up[1] * front[2] - up[2] * front[1], up[2] * front[0] - up[0] * front[2], up[0] * front[1] - up[1] * front[0]];
	const toFileDirection = (vector) => [0, 1, 2].map((axis) => right[axis] * vector[0] + up[axis] * vector[1] + front[axis] * vector[2] + 0);
	const toFilePosition = (vector) => toFileDirection(vector).map((value) => value * unitsPerMeter);
	const createAxisRecordList = (name, axis) => {
		const index = axis.findIndex((value) => value !== 0);
		return [createPropertyRecord(name, "int", [writeInteger(index)]), createPropertyRecord(name + "Sign", "int", [writeInteger(axis[index])])];
	};
	const settingRecordList = [...createAxisRecordList("UpAxis", up), ...createAxisRecordList("FrontAxis", front), ...createAxisRecordList("CoordAxis", right)];
	if (unitScaleFactor !== null) {
		settingRecordList.push(createPropertyRecord("UnitScaleFactor", "double", [writeDouble(unitScaleFactor)]));
	}
	const createModel = (id, name, recordList) => createNode("Model", [writeLong(id), writeText(name + "\u0000\u0001Model"), writeText(hasMesh ? "Mesh" : "Null")], [createNode("Properties70", [], recordList)]);
	const createMaterial = (id, name, color) => createNode("Material", [writeLong(id), writeText(name + "\u0000\u0001Material"), writeText("")], [createNode("Properties70", [], [createVectorRecord("DiffuseColor", color)])]);
	const createNameNodes = (name) => [createNode(name, [writeText(imageFileName)]), createNode("RelativeFilename", [writeText(imageRelativeName)])];
	const objectList = [
		createModel(201, "Body", [createVectorRecord("Lcl Translation", toFilePosition([0, 0.5, 0]))]),
		createModel(202, "Arm", [createVectorRecord("Lcl Translation", toFilePosition([0.3, 0.3, 0])), createVectorRecord("GeometricTranslation", toFilePosition([0.25, 0, 0])), ...armRecordList]),
	];
	const connectionList = [["OO", 201, 0], ["OO", 202, 201]];
	if (hasMesh) {
		objectList.push(createBoxNode(101, [0, 0, 0], [0.6, 1, 0.4], [0, 1, 1, 1, 1, 1], toFileDirection, unitsPerMeter), createBoxNode(102, [0, 0, 0], [0.5, 0.2, 0.2], [0, 0, 0, 0, 0, 0], toFileDirection, unitsPerMeter));
		objectList.push(createMaterial(301, "Front", [1, 1, 1]), createMaterial(302, "Side", [0.1, 0.8, 0.1]), createMaterial(303, "Arm", [0.9, 0.8, 0.1]));
		objectList.push(createNode("Texture", [writeLong(401), writeText("Pattern\u0000\u0001Texture"), writeText("")], createNameNodes("FileName")));
		objectList.push(createNode("Video", [writeLong(402), writeText("Pattern\u0000\u0001Video"), writeText("Clip")], [...createNameNodes("Filename"), ...(imageBytes !== null ? [createNode("Content", [writeBlock("R", imageBytes)])] : [])]));
		connectionList.push(["OO", 101, 201], ["OO", 102, 202], ["OO", 301, 201], ["OO", 302, 201], ["OO", 303, 202], ["OP", 401, 301, "DiffuseColor"], ["OO", 402, 401]);
	}
	const createStack = (id, name) => createNode("AnimationStack", [writeLong(id), writeText(name + "\u0000\u0001AnimStack"), writeText("")]);
	const createLayer = (id) => createNode("AnimationLayer", [writeLong(id), writeText("Base\u0000\u0001AnimLayer"), writeText("")]);
	objectList.push(createStack(500, "Take 001"), createLayer(501), createStack(510, "Swing"), createLayer(511), createNode("AnimationCurveNode", [writeLong(520), writeText("R\u0000\u0001AnimCurveNode"), writeText("")]));
	connectionList.push(["OO", 501, 500], ["OO", 511, 510], ["OO", 520, 511], ["OP", 520, 202, "Lcl Rotation"]);
	toFileDirection([0, 0, 90]).forEach((degree, axis) => {
		objectList.push(createNode("AnimationCurve", [writeLong(530 + axis), writeText("\u0000\u0001AnimCurve"), writeText("")], [createNode("KeyTime", [writeArray("l", new BigInt64Array([0n, FBX_SECOND]))]), createNode("KeyValueFloat", [writeArray("f", new Float32Array([0, degree]))])]));
		connectionList.push(["OP", 530 + axis, 520, "d|" + "XYZ"[axis]]);
	});
	return encodeFbx([
		createNode("GlobalSettings", [], [createNode("Properties70", [], settingRecordList)]),
		createNode("Objects", [], objectList),
		createConnectionsNode(connectionList),
	]);
}

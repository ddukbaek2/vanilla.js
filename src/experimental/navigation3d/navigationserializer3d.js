//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { NavigationMeshSettings3D } from "./navigationsettings3d.js";
import { NavigationTileData3D } from "./navigationtile3d.js";


//==============================================================================
// 메시의 저장 꼴. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 작은 끝 먼저. "VNAV", 버전, 설정 열, 이음들, 타일들(z, x 차례). 러스트 vanilla-engine 과 같은 바이트를 쓰고 읽는다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 파일 머리. ("VNAV")
const MAGIC = 0x56414e56;
// 자료 꼴의 버전.
const FORMAT_VERSION = 1;
// 타일 자리의 한도.
const TILE_LIMIT = 1048576;


//==============================================================================
// 바이트 쓰기.
//==============================================================================
export class NavigationByteWriter3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.bytes = new System.Uint8Array(1024);
		this.view = new System.DataView(this.bytes.buffer);
		this.length = 0;
	}

	//==============================================================================
	// 자리 마련하고 쓸 자리 반환.
	//==============================================================================
	/**
	 * @param { number } size
	 * @returns { number }
	 */
	#reserve(size) {
		if (this.length + size > this.bytes.length) {
			const bytes = new System.Uint8Array(System.Math.max(this.bytes.length * 2, this.length + size));
			bytes.set(this.bytes);
			this.bytes = bytes;
			this.view = new System.DataView(bytes.buffer);
		}
		const offset = this.length;
		this.length += size;
		return offset;
	}

	//==============================================================================
	// 부호 없는 8 비트 쓰기.
	//==============================================================================
	/**
	 * @param { number } value
	 */
	writeUint8(value) {
		const offset = this.#reserve(1);
		this.view.setUint8(offset, value);
	}

	//==============================================================================
	// 부호 없는 16 비트 쓰기.
	//==============================================================================
	/**
	 * @param { number } value
	 */
	writeUint16(value) {
		const offset = this.#reserve(2);
		this.view.setUint16(offset, value, true);
	}

	//==============================================================================
	// 부호 없는 32 비트 쓰기.
	//==============================================================================
	/**
	 * @param { number } value
	 */
	writeUint32(value) {
		const offset = this.#reserve(4);
		this.view.setUint32(offset, value, true);
	}

	//==============================================================================
	// 부호 있는 32 비트 쓰기.
	//==============================================================================
	/**
	 * @param { number } value
	 */
	writeInt32(value) {
		const offset = this.#reserve(4);
		this.view.setInt32(offset, value, true);
	}

	//==============================================================================
	// 32 비트 실수 쓰기.
	//==============================================================================
	/**
	 * @param { number } value
	 */
	writeFloat32(value) {
		const offset = this.#reserve(4);
		this.view.setFloat32(offset, value, true);
	}

	//==============================================================================
	// 64 비트 실수 쓰기.
	//==============================================================================
	/**
	 * @param { number } value
	 */
	writeFloat64(value) {
		const offset = this.#reserve(8);
		this.view.setFloat64(offset, value, true);
	}

	//==============================================================================
	// 쓴 바이트 반환.
	//==============================================================================
	/**
	 * @returns { Uint8Array }
	 */
	toBytes() {
		return this.bytes.slice(0, this.length);
	}
}

//==============================================================================
// 바이트 읽기. (끝을 넘으면 isFailed 가 참이 되고 0 을 준다)
//==============================================================================
export class NavigationByteReader3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { Uint8Array } bytes
	 */
	constructor(bytes) {
		super();
		this.view = new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		this.offset = 0;
		this.isFailed = false;
	}

	//==============================================================================
	// 읽을 자리 반환. (모자라면 -1)
	//==============================================================================
	/**
	 * @param { number } size
	 * @returns { number }
	 */
	#take(size) {
		if (this.isFailed || this.offset + size > this.view.byteLength) {
			this.isFailed = true;
			return -1;
		}
		const offset = this.offset;
		this.offset += size;
		return offset;
	}

	//==============================================================================
	// 남은 바이트 수 반환.
	//==============================================================================
	/**
	 * @returns { number }
	 */
	getRemaining() {
		return this.view.byteLength - this.offset;
	}

	//==============================================================================
	// 부호 없는 8 비트 읽기.
	//==============================================================================
	/**
	 * @returns { number }
	 */
	readUint8() {
		const offset = this.#take(1);
		return offset < 0 ? 0 : this.view.getUint8(offset);
	}

	//==============================================================================
	// 부호 없는 16 비트 읽기.
	//==============================================================================
	/**
	 * @returns { number }
	 */
	readUint16() {
		const offset = this.#take(2);
		return offset < 0 ? 0 : this.view.getUint16(offset, true);
	}

	//==============================================================================
	// 부호 없는 32 비트 읽기.
	//==============================================================================
	/**
	 * @returns { number }
	 */
	readUint32() {
		const offset = this.#take(4);
		return offset < 0 ? 0 : this.view.getUint32(offset, true);
	}

	//==============================================================================
	// 부호 있는 32 비트 읽기.
	//==============================================================================
	/**
	 * @returns { number }
	 */
	readInt32() {
		const offset = this.#take(4);
		return offset < 0 ? 0 : this.view.getInt32(offset, true);
	}

	//==============================================================================
	// 32 비트 실수 읽기.
	//==============================================================================
	/**
	 * @returns { number }
	 */
	readFloat32() {
		const offset = this.#take(4);
		return offset < 0 ? 0 : this.view.getFloat32(offset, true);
	}

	//==============================================================================
	// 64 비트 실수 읽기.
	//==============================================================================
	/**
	 * @returns { number }
	 */
	readFloat64() {
		const offset = this.#take(8);
		return offset < 0 ? 0 : this.view.getFloat64(offset, true);
	}
}

//==============================================================================
// 머리와 설정 쓰기.
//==============================================================================
/**
 * @param { NavigationByteWriter3D } writer
 * @param { NavigationMeshSettings3D } settings
 */
export function writeHeader(writer, settings) {
	writer.writeUint32(MAGIC);
	writer.writeUint32(FORMAT_VERSION);
	writer.writeFloat64(settings.cellSize);
	writer.writeFloat64(settings.tileSize);
	writer.writeFloat64(settings.agentRadius);
	writer.writeFloat64(settings.agentHeight);
	writer.writeFloat64(settings.stepHeight);
	writer.writeFloat64(settings.slopeLimit);
	writer.writeFloat64(settings.minimumRegionArea);
	writer.writeFloat64(settings.edgeMaximumError);
	writer.writeFloat64(settings.detailSampleDistance);
	writer.writeFloat64(settings.detailMaximumError);
}

//==============================================================================
// 머리와 설정 읽기. (꼴이나 버전이 다르거나 값이 틀리면 null)
//==============================================================================
/**
 * @param { NavigationByteReader3D } reader
 * @returns { NavigationMeshSettings3D | null }
 */
export function readHeader(reader) {
	if (reader.readUint32() !== MAGIC || reader.readUint32() !== FORMAT_VERSION) {
		return null;
	}
	const settings = new NavigationMeshSettings3D();
	const valueList = [];
	for (let index = 0; index < 10; ++index) {
		valueList.push(reader.readFloat64());
	}
	if (reader.isFailed || valueList.some((value) => !System.Number.isFinite(value) || value < 0) || valueList[0] <= 0) {
		return null;
	}
	settings.cellSize = valueList[0];
	settings.tileSize = valueList[1];
	settings.agentRadius = valueList[2];
	settings.agentHeight = valueList[3];
	settings.stepHeight = valueList[4];
	settings.slopeLimit = valueList[5];
	settings.minimumRegionArea = valueList[6];
	settings.edgeMaximumError = valueList[7];
	settings.detailSampleDistance = valueList[8];
	settings.detailMaximumError = valueList[9];
	// 쓸 수 있는 값으로 고친 것과 다르면 틀린 자료다.
	const usable = settings.clone();
	const usableList = [usable.cellSize, usable.tileSize, usable.agentRadius, usable.agentHeight, usable.stepHeight, usable.slopeLimit, usable.minimumRegionArea, usable.edgeMaximumError, usable.detailSampleDistance, usable.detailMaximumError];
	if (usableList.some((value, index) => value !== valueList[index])) {
		return null;
	}
	return settings;
}

//==============================================================================
// 타일 쓰기.
//==============================================================================
/**
 * @param { NavigationByteWriter3D } writer
 * @param { NavigationTileData3D } data
 */
export function writeTile(writer, data) {
	writer.writeInt32(data.x);
	writer.writeInt32(data.z);
	writer.writeUint32(data.cornerX.length);
	writer.writeUint32(data.polygonCount);
	writer.writeUint32(data.polygonVertices.length);
	writer.writeUint32(data.detailVertices.length / 3);
	writer.writeUint32(data.detailTriangles.length / 3);
	for (let vertex = 0; vertex < data.cornerX.length; ++vertex) {
		writer.writeUint16(data.cornerX[vertex]);
		writer.writeUint16(data.cornerZ[vertex]);
		writer.writeFloat32(data.heights[vertex]);
	}
	for (let polygon = 0; polygon < data.polygonCount; ++polygon) {
		writer.writeUint8(data.polygonStarts[polygon + 1] - data.polygonStarts[polygon]);
		writer.writeUint8(data.polygonAreas[polygon]);
		writer.writeUint16(data.detailVertexStarts[polygon + 1] - data.detailVertexStarts[polygon]);
		writer.writeUint16(data.detailTriangleStarts[polygon + 1] - data.detailTriangleStarts[polygon]);
	}
	for (const vertex of data.polygonVertices) {
		writer.writeUint16(vertex);
	}
	for (const neighbor of data.polygonNeighbors) {
		writer.writeInt32(neighbor);
	}
	for (const value of data.detailVertices) {
		writer.writeFloat32(value);
	}
	for (const point of data.detailTriangles) {
		writer.writeUint16(point);
	}
}

//==============================================================================
// 타일 읽기. (번호가 틀리거나 바이트가 모자라면 null)
//==============================================================================
/**
 * @param { NavigationByteReader3D } reader
 * @param { NavigationMeshSettings3D } settings
 * @returns { NavigationTileData3D | null }
 */
export function readTile(reader, settings) {
	const data = new NavigationTileData3D(reader.readInt32(), reader.readInt32());
	const vertexCount = reader.readUint32();
	const polygonCount = reader.readUint32();
	const polygonVertexCount = reader.readUint32();
	const detailVertexCount = reader.readUint32();
	const detailTriangleCount = reader.readUint32();
	if (reader.isFailed || System.Math.abs(data.x) >= TILE_LIMIT || System.Math.abs(data.z) >= TILE_LIMIT || vertexCount * 8 + polygonCount * 6 + polygonVertexCount * 6 + detailVertexCount * 12 + detailTriangleCount * 6 > reader.getRemaining()) {
		return null;
	}
	for (let vertex = 0; vertex < vertexCount; ++vertex) {
		data.cornerX.push(reader.readUint16());
		data.cornerZ.push(reader.readUint16());
		data.heights.push(reader.readFloat32());
		if (data.cornerX[vertex] > settings.tileSize || data.cornerZ[vertex] > settings.tileSize || !System.Number.isFinite(data.heights[vertex])) {
			return null;
		}
	}
	data.polygonCount = polygonCount;
	for (let polygon = 0; polygon < polygonCount; ++polygon) {
		const count = reader.readUint8();
		if (count < 3) {
			return null;
		}
		data.polygonStarts.push(data.polygonStarts[polygon] + count);
		data.polygonAreas.push(reader.readUint8() & 63);
		data.detailVertexStarts.push(data.detailVertexStarts[polygon] + reader.readUint16());
		data.detailTriangleStarts.push(data.detailTriangleStarts[polygon] + reader.readUint16());
	}
	if (data.polygonStarts[polygonCount] !== polygonVertexCount || data.detailVertexStarts[polygonCount] !== detailVertexCount || data.detailTriangleStarts[polygonCount] !== detailTriangleCount) {
		return null;
	}
	for (let index = 0; index < polygonVertexCount; ++index) {
		data.polygonVertices.push(reader.readUint16());
		if (data.polygonVertices[index] >= vertexCount) {
			return null;
		}
	}
	for (let index = 0; index < polygonVertexCount; ++index) {
		data.polygonNeighbors.push(reader.readInt32());
		if (data.polygonNeighbors[index] < -5 || data.polygonNeighbors[index] >= polygonCount) {
			return null;
		}
	}
	for (let index = 0; index < detailVertexCount * 3; ++index) {
		data.detailVertices.push(reader.readFloat32());
		if (!System.Number.isFinite(data.detailVertices[index])) {
			return null;
		}
	}
	for (let polygon = 0; polygon < polygonCount; ++polygon) {
		const limit = data.polygonStarts[polygon + 1] - data.polygonStarts[polygon] + data.detailVertexStarts[polygon + 1] - data.detailVertexStarts[polygon];
		for (let index = data.detailTriangleStarts[polygon] * 3; index < data.detailTriangleStarts[polygon + 1] * 3; ++index) {
			data.detailTriangles.push(reader.readUint16());
			if (data.detailTriangles[index] >= limit) {
				return null;
			}
		}
	}
	return reader.isFailed ? null : data;
}

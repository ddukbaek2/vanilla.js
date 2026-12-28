//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Vector3 } from "../base/vector3.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 지형 하나가 쓸 수 있는 레이어 수. (무게 그림 한 장이 레이어 넷이라 네 장)
export const TERRAIN_MAXIMUM_LAYERS = 16;
// 높이 격자 한 변의 가장 큰 점 수.
export const TERRAIN_MAXIMUM_RESOLUTION = 4097;
// 무게의 합. (한 칸의 레이어 무게를 모두 더한 값)
const WEIGHT_TOTAL = 255;
// 바이트 꼴의 머리말. (VTER, 판 번호, 머리 길이)
const BYTES_MAGIC = [0x56, 0x54, 0x45, 0x52];
const BYTES_VERSION = 1;
const BYTES_HEADER_LENGTH = 40;
// 머리의 깃발. (무게 뒤에 구멍의 비트가 이어진다, 구멍이 없는 파일은 깃발이 0 이다)
const BYTES_FLAG_HOLES = 1;
// 노이즈 붓의 옥타브 수. (한 옥타브마다 두 배 촘촘하고 반만큼 낮다)
const NOISE_OCTAVE_COUNT = 4;
// 노이즈의 기울기 여덟 쪽. (x, z 를 이어 담았다)
const NOISE_GRADIENTS = [1, 0, -1, 0, 0, 1, 0, -1, 1, 1, -1, 1, 1, -1, -1, -1];
// 칠하기가 멎지 않게 하는 세기. (이보다 센 붓은 한 번에 적어도 1 을 옮긴다)
const PAINT_MINIMUM_STRENGTH = 0.02;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 0 과 1 사이로 자르기.
//==============================================================================
/**
 * @param { number } value
 * @returns { number }
 */
function clampUnit(value) {
	return System.Math.min(System.Math.max(value, 0), 1);
}

//==============================================================================
// 2^n + 1 인지.
//==============================================================================
/**
 * @param { number } resolution
 * @returns { boolean }
 */
function isTerrainResolution(resolution) {
	if (!System.Number.isInteger(resolution) || resolution < 3 || resolution > TERRAIN_MAXIMUM_RESOLUTION) {
		return false;
	}
	const cellCount = resolution - 1;
	return (cellCount & (cellCount - 1)) === 0;
}

//==============================================================================
// 레이어 수에 드는 무게 그림 장 수. (한 장이 레이어 넷)
//==============================================================================
/**
 * @param { number } layerCount
 * @returns { number }
 */
function readSliceCount(layerCount) {
	return System.Math.ceil(layerCount / 4);
}

//==============================================================================
// 노이즈 격자점의 섞은 수. (두 엔진이 같은 값, 32 비트 정수 셈만 쓴다)
//==============================================================================
/**
 * @param { number } column
 * @param { number } row
 * @param { number } seed
 * @returns { number }
 */
function hashNoisePoint(column, row, seed) {
	let hash = System.Math.imul(column | 0, 0x27D4EB2D) ^ System.Math.imul(row | 0, 0x165667B1) ^ System.Math.imul(seed | 0, 0x9E3779B1 | 0);
	hash = System.Math.imul(hash ^ (hash >>> 15), 0x85EBCA6B | 0);
	hash = System.Math.imul(hash ^ (hash >>> 13), 0xC2B2AE35 | 0);
	return (hash ^ (hash >>> 16)) >>> 0;
}

//==============================================================================
// 격자점 하나가 노이즈에 주는 몫.
//==============================================================================
/**
 * @param { number } column
 * @param { number } row
 * @param { number } offsetX
 * @param { number } offsetZ
 * @param { number } seed
 * @returns { number }
 */
function readNoiseCorner(column, row, offsetX, offsetZ, seed) {
	const direction = (hashNoisePoint(column, row, seed) & 7) * 2;
	return NOISE_GRADIENTS[direction] * offsetX + NOISE_GRADIENTS[direction + 1] * offsetZ;
}

//==============================================================================
// 기울기 노이즈 하나. (대략 -1 ~ 1, 격자점에서 0)
//==============================================================================
/**
 * @param { number } x
 * @param { number } z
 * @param { number } seed
 * @returns { number }
 */
function readGradientNoise(x, z, seed) {
	const column = System.Math.floor(x);
	const row = System.Math.floor(z);
	const offsetX = x - column;
	const offsetZ = z - row;
	const blendX = offsetX * offsetX * offsetX * (offsetX * (offsetX * 6 - 15) + 10);
	const blendZ = offsetZ * offsetZ * offsetZ * (offsetZ * (offsetZ * 6 - 15) + 10);
	const top = readNoiseCorner(column, row, offsetX, offsetZ, seed) * (1 - blendX) + readNoiseCorner(column + 1, row, offsetX - 1, offsetZ, seed) * blendX;
	const bottom = readNoiseCorner(column, row + 1, offsetX, offsetZ - 1, seed) * (1 - blendX) + readNoiseCorner(column + 1, row + 1, offsetX - 1, offsetZ - 1, seed) * blendX;
	return top * (1 - blendZ) + bottom * blendZ;
}

//==============================================================================
// 옥타브를 겹친 노이즈. (대략 -1 ~ 1)
//==============================================================================
/**
 * @param { number } x
 * @param { number } z
 * @param { number } seed
 * @returns { number }
 */
function readFractalNoise(x, z, seed) {
	let sum = 0;
	let amplitude = 1;
	let amplitudeSum = 0;
	let frequency = 1;
	for (let octave = 0; octave < NOISE_OCTAVE_COUNT; ++octave) {
		sum += readGradientNoise(x * frequency, z * frequency, seed + octave) * amplitude;
		amplitudeSum += amplitude;
		amplitude *= 0.5;
		frequency *= 2;
	}
	return sum / amplitudeSum;
}

//==============================================================================
// 담을 수 있는 높이인지. (f32 로 담으므로 f32 의 범위를 넘는 수는 무한이 되어 저장한 파일을 다시 읽지 못한다)
//==============================================================================
/**
 * @param { number } height
 * @returns { boolean }
 */
function isStorableHeight(height) {
	return System.Number.isFinite(System.Math.fround(height));
}

//==============================================================================
// 붓의 값 채우기. (주지 않은 칸은 기본 값, 쓸 수 없는 붓이면 null)
//==============================================================================
/**
 * @param { object } brush
 * @returns { { x: number, z: number, radius: number, strength: number, falloff: number } | null }
 */
function readBrush(brush) {
	const strength = brush.strength !== undefined ? brush.strength : 1;
	const falloff = brush.falloff !== undefined ? brush.falloff : 0.5;
	if (!System.Number.isFinite(brush.x) || !System.Number.isFinite(brush.z) || !(brush.radius > 0) || !System.Number.isFinite(brush.radius) || !System.Number.isFinite(strength) || !System.Number.isFinite(falloff)) {
		return null;
	}
	return { x: brush.x, z: brush.z, radius: brush.radius, strength: strength, falloff: clampUnit(falloff) };
}

//==============================================================================
// 붓의 가장자리 풀림. (안쪽은 1, 반지름에서 0, 그 사이는 부드러운 곡선)
//==============================================================================
/**
 * @param { { radius: number, falloff: number } } brush
 * @param { number } deltaX
 * @param { number } deltaZ
 * @returns { number }
 */
function readBrushMask(brush, deltaX, deltaZ) {
	const distance = System.Math.sqrt(deltaX * deltaX + deltaZ * deltaZ);
	if (distance >= brush.radius) {
		return 0;
	}
	const innerRadius = brush.radius * (1 - brush.falloff);
	if (distance <= innerRadius) {
		return 1;
	}
	const amount = (brush.radius - distance) / (brush.radius - innerRadius);
	return amount * amount * (3 - 2 * amount);
}

//==============================================================================
// 격자에서 네모 만들기. (양 끝을 포함한 범위를 격자 안으로 자른다, 비면 null)
//==============================================================================
/**
 * @param { number } firstColumn
 * @param { number } firstRow
 * @param { number } lastColumn
 * @param { number } lastRow
 * @param { number } count
 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null }
 */
function createRegion(firstColumn, firstRow, lastColumn, lastRow, count) {
	const column = System.Math.max(firstColumn, 0);
	const row = System.Math.max(firstRow, 0);
	const columnCount = System.Math.min(lastColumn, count - 1) - column + 1;
	const rowCount = System.Math.min(lastRow, count - 1) - row + 1;
	if (!(columnCount > 0) || !(rowCount > 0)) {
		return null;
	}
	return { column: column, row: row, columnCount: columnCount, rowCount: rowCount };
}


//==============================================================================
// 지형 자료. (정사각 격자의 높이와 레이어 무게, 유니티 TerrainData 자리)
// - 좌표는 지형 기준이다. 원점은 격자의 첫 점(모서리)이고 칸은 +x 와 +z 로 이어지며 높이는 y 다. 월드 자리에서 읽으려면 Terrain3D 의 readWorldHeight 와 raycast 를 쓴다.
// - 높이: 한 변이 2^n + 1 인 점(3 ~ 4097)의 Float32. 점 (column, row) 는 heights[row * resolution + column] 이고 단위는 미터다.
//   칸 하나는 (column, row) 와 (column + 1, row + 1) 을 잇는 대각선으로 나눈 삼각형 둘이다. 그리는 메시, 높이 읽기, 광선, 물리의 HeightField3D 가 모두 같은 면을 본다.
// - 레이어 무게: 한 변이 weightResolution 인 칸마다 레이어(1 ~ 16)의 무게를 8 비트로 둔다. 한 칸의 합은 늘 255 다. 처음에는 레이어 0 이 모두 덮는다.
//   레이어 넷이 RGBA 한 장이고 장이 차례로 이어진다. (칸의 값은 칸 가운데의 무게)
// - 편집: 붓({ x, z, radius, strength, falloff })으로 올리고, 다듬고, 평평하게 하고, 정한 높이로 맞추고, 노이즈를 얹고, 레이어를 칠한다.
//   편집 함수는 바뀐 네모 { column, row, columnCount, rowCount } 를 돌려준다. (바뀐 것이 없으면 null) 높이는 Terrain3D.updateHeights, 무게는 Terrain3D.updateWeights 에 그대로 넘긴다.
// - 되돌리기: 편집 앞에 readHeights(네모)나 readWeights(네모)로 떠 두고 writeHeights, writeWeights 로 되돌린다. (붓이 닿을 네모는 readBrushRegion)
// - 파일: writeBytes 와 createFromBytes. 두 엔진이 같은 꼴을 읽고 쓴다. 모두 리틀 엔디언이다.
//   0 "VTER", 4 판 번호(u32, 지금 1), 8 resolution(u32), 12 layerCount(u32), 16 weightResolution(u32), 20 깃발(u32, 구멍이 있으면 1, 없으면 0), 24 width(f64), 32 depth(f64), 40 높이(f32 x resolution^2), 그 뒤 무게(u8 x weightResolution^2 x 4 x 장 수).
//   깃발이 1 이면 그 뒤에 구멍이 이어진다. 칸 (resolution - 1)^2 개를 줄 차례로 비트 하나씩, 여덟 칸이 한 바이트이고 낮은 비트가 앞의 칸이다.
// - 구멍: 칸 하나하나를 뚫을 수 있다. (동굴과 지하의 입구, 유니티의 Paint Holes) 뚫린 칸은 그리지 않고, 광선과 충돌과 길 찾기와 뿌리기가 그 칸의 면을 없는 것으로 본다.
//   높이는 그대로 남는다. (readHeight 는 구멍에서도 높이를 주니, 면이 있는지는 isHoleAt 으로 본다)
// - 크기와 해상도 바꾸기: createResized 가 모양을 지킨 새 자료를 준다. 이미 지은 자료의 점 수와 크기는 바뀌지 않는다.
// - 노이즈와 붓의 셈은 사칙과 제곱근만 써서 두 엔진이 같은 값을 낸다.
//==============================================================================
/**
 * @example <caption>언덕을 올리고 길을 칠한 뒤 높이 읽기</caption>
 * import { TerrainData } from "./vanilla.js";
 * const terrainData = TerrainData.create({ resolution: 129, width: 256, depth: 256, layerCount: 4 });
 * terrainData.raiseHeights({ x: 128, z: 128, radius: 60, strength: 20 });
 * const region = terrainData.paintLayer({ x: 128, z: 128, radius: 10 }, 1);
 * console.log(terrainData.readHeight(128, 128), terrainData.readLayerWeight(1, 128, 128), region !== null);
 */
export class TerrainData extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #resolution;
	/** @private @type { number } */ #width;
	/** @private @type { number } */ #depth;
	/** @private @type { number } */ #layerCount;
	/** @private @type { number } */ #weightResolution;
	/** @private @type { Float32Array } */ #heights;
	/** @private @type { Uint8Array } */ #weights; // 레이어 넷이 RGBA 한 장, 장이 차례로 이어진다.
	/** @private @type { Uint8Array | null } */ #holes; // 칸마다 하나, 뚫렸으면 1. (뚫린 칸이 없으면 null)
	/** @private @type { number } */ #holeCount;

	//==============================================================================
	// 생성. (create, createFromHeightSamples, createFromBytes 가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { { resolution: number, width: number, depth: number, layerCount: number, weightResolution: number } } settings 살핀 값.
	 * @private
	 */
	constructor(settings) {
		super();

		this.#resolution = settings.resolution;
		this.#width = settings.width;
		this.#depth = settings.depth;
		this.#layerCount = settings.layerCount;
		this.#weightResolution = settings.weightResolution;
		this.#heights = new System.Float32Array(settings.resolution * settings.resolution);
		const texelCount = settings.weightResolution * settings.weightResolution;
		this.#weights = new System.Uint8Array(texelCount * 4 * readSliceCount(settings.layerCount));
		for (let texel = 0; texel < texelCount; ++texel) {
			this.#weights[texel * 4] = WEIGHT_TOTAL;
		}
		this.#holes = null;
		this.#holeCount = 0;
	}

	//==============================================================================
	// 만들기. (정적, 높이 0 의 평평한 땅에 레이어 0)
	//==============================================================================
	/**
	 * @param { object } [options] 지형 값. ({ resolution = 129 (한 변의 점 수, 2^n + 1), width = 128 (x 쪽 미터), depth = 128 (z 쪽 미터), layerCount = 4 (1 ~ 16), weightResolution = resolution - 1 (무게 그림 한 변의 칸 수) })
	 * @returns { TerrainData | null } 새 지형 자료. (값이 맞지 않으면 null)
	 * @example <caption>가로 세로 512 미터, 점 사이 1 미터</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 513, width: 512, depth: 512, layerCount: 8 });
	 * console.log(terrainData.getCellWidth(), terrainData.getLayerCount(), TerrainData.create({ resolution: 100 }) === null);
	 */
	static create(options = {}) {
		const resolution = options.resolution !== undefined ? options.resolution : 129;
		const width = options.width !== undefined ? options.width : 128;
		const depth = options.depth !== undefined ? options.depth : 128;
		const layerCount = options.layerCount !== undefined ? options.layerCount : 4;
		const weightResolution = options.weightResolution !== undefined ? options.weightResolution : resolution - 1;
		if (!isTerrainResolution(resolution) || !(width > 0) || !System.Number.isFinite(width) || !(depth > 0) || !System.Number.isFinite(depth)) {
			return null;
		}
		if (!System.Number.isInteger(layerCount) || layerCount < 1 || layerCount > TERRAIN_MAXIMUM_LAYERS) {
			return null;
		}
		if (!System.Number.isInteger(weightResolution) || weightResolution < 1 || weightResolution > TERRAIN_MAXIMUM_RESOLUTION) {
			return null;
		}
		return new TerrainData({ resolution: resolution, width: width, depth: depth, layerCount: layerCount, weightResolution: weightResolution });
	}

	//==============================================================================
	// 높이 그림에서 만들기. (정적, 8 비트나 16 비트 회색 그림의 값, 첫 줄이 z = 0)
	// - 그림의 크기가 격자와 달라도 된다. 양 끝을 맞추고 사이는 네 화소로 부드럽게 읽는다.
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } samples 화소마다 값 하나. (Uint8Array, Uint16Array, Float32Array)
	 * @param { number } sampleWidth 그림의 가로 화소 수. (2 이상)
	 * @param { number } sampleHeight 그림의 세로 화소 수. (2 이상)
	 * @param { number } sampleMaximum 가장 밝은 값. (8 비트면 255, 16 비트면 65535, 실수 그림이면 1)
	 * @param { number } minimumHeight 값 0 의 높이. (미터)
	 * @param { number } maximumHeight 가장 밝은 값의 높이. (미터)
	 * @param { object } [options] create 와 같은 지형 값.
	 * @returns { TerrainData | null } 새 지형 자료. (값이 맞지 않으면 null)
	 * @example <caption>16 비트 높이 그림에서</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const samples = new Uint16Array([0, 65535, 0, 65535]);
	 * const terrainData = TerrainData.createFromHeightSamples(samples, 2, 2, 65535, 0, 40, { resolution: 5, width: 4, depth: 4 });
	 * console.log(terrainData.getHeight(0, 0), terrainData.getHeight(2, 2), terrainData.getHeight(4, 4));
	 */
	static createFromHeightSamples(samples, sampleWidth, sampleHeight, sampleMaximum, minimumHeight, maximumHeight, options = {}) {
		if (!(sampleWidth >= 2) || !(sampleHeight >= 2) || samples.length < sampleWidth * sampleHeight || !(sampleMaximum > 0) || !isStorableHeight(minimumHeight) || !isStorableHeight(maximumHeight)) {
			return null;
		}
		const terrainData = TerrainData.create(options);
		if (terrainData === null) {
			return null;
		}
		const resolution = terrainData.#resolution;
		const heights = terrainData.#heights;
		const scale = (maximumHeight - minimumHeight) / sampleMaximum;
		for (let row = 0; row < resolution; ++row) {
			const sampleZ = row * (sampleHeight - 1) / (resolution - 1);
			const sampleRow = System.Math.min(System.Math.floor(sampleZ), sampleHeight - 2);
			const blendZ = sampleZ - sampleRow;
			for (let column = 0; column < resolution; ++column) {
				const sampleX = column * (sampleWidth - 1) / (resolution - 1);
				const sampleColumn = System.Math.min(System.Math.floor(sampleX), sampleWidth - 2);
				const blendX = sampleX - sampleColumn;
				const offset = sampleRow * sampleWidth + sampleColumn;
				const top = samples[offset] * (1 - blendX) + samples[offset + 1] * blendX;
				const bottom = samples[offset + sampleWidth] * (1 - blendX) + samples[offset + sampleWidth + 1] * blendX;
				const height = minimumHeight + (top * (1 - blendZ) + bottom * blendZ) * scale;
				if (!isStorableHeight(height)) {
					return null;
				}
				heights[row * resolution + column] = height;
			}
		}
		return terrainData;
	}

	//==============================================================================
	// 바이트에서 만들기. (정적, writeBytes 의 꼴, 머리말)
	//==============================================================================
	/**
	 * @param { Uint8Array } bytes writeBytes 가 낸 바이트.
	 * @returns { TerrainData | null } 새 지형 자료. (꼴이 다르거나 모르는 판이거나 길이가 맞지 않으면 null)
	 * @example <caption>저장하고 다시 읽기</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 17, width: 16, depth: 16 });
	 * terrainData.setHeight(3, 4, 2.5);
	 * const loaded = TerrainData.createFromBytes(terrainData.writeBytes());
	 * console.log(loaded.getHeight(3, 4), TerrainData.createFromBytes(new Uint8Array(4)) === null);
	 */
	static createFromBytes(bytes) {
		if (bytes.length < BYTES_HEADER_LENGTH) {
			return null;
		}
		for (let index = 0; index < 4; ++index) {
			if (bytes[index] !== BYTES_MAGIC[index]) {
				return null;
			}
		}
		const view = new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		if (view.getUint32(4, true) !== BYTES_VERSION) {
			return null;
		}
		const terrainData = TerrainData.createForBytes(view, bytes.length);
		if (terrainData === null) {
			return null;
		}
		const heights = terrainData.#heights;
		for (let index = 0; index < heights.length; ++index) {
			heights[index] = view.getFloat32(BYTES_HEADER_LENGTH + index * 4, true);
			if (!System.Number.isFinite(heights[index])) {
				return null;
			}
		}
		const weightOffset = BYTES_HEADER_LENGTH + heights.length * 4;
		terrainData.#weights.set(bytes.subarray(weightOffset, weightOffset + terrainData.#weights.length));
		if (view.getUint32(20, true) === BYTES_FLAG_HOLES) {
			const holeOffset = weightOffset + terrainData.#weights.length;
			const cellCount = (terrainData.#resolution - 1) * (terrainData.#resolution - 1);
			for (let cell = 0; cell < cellCount; ++cell) {
				if ((bytes[holeOffset + (cell >> 3)] >> (cell & 7) & 1) !== 0) {
					terrainData.writeHoleCell(cell, true);
				}
			}
		}
		return terrainData;
	}

	//==============================================================================
	// 바이트의 머리를 읽어 빈 자료 짓기. (정적, 자리를 잡기 전에 길이부터 견준다)
	//==============================================================================
	/**
	 * @param { DataView } view 바이트.
	 * @param { number } byteLength 바이트 수.
	 * @returns { TerrainData | null }
	 * @private
	 */
	static createForBytes(view, byteLength) {
		const resolution = view.getUint32(8, true);
		const layerCount = view.getUint32(12, true);
		const weightResolution = view.getUint32(16, true);
		const flags = view.getUint32(20, true);
		if (flags !== 0 && flags !== BYTES_FLAG_HOLES) {
			return null;
		}
		const holeLength = flags === BYTES_FLAG_HOLES ? System.Math.ceil((resolution - 1) * (resolution - 1) / 8) : 0;
		if (byteLength !== BYTES_HEADER_LENGTH + resolution * resolution * 4 + weightResolution * weightResolution * 4 * readSliceCount(layerCount) + holeLength) {
			return null;
		}
		return TerrainData.create({ resolution: resolution, width: view.getFloat64(24, true), depth: view.getFloat64(32, true), layerCount: layerCount, weightResolution: weightResolution });
	}

	//==============================================================================
	// 크기, 해상도, 높이 범위를 바꾼 새 자료 짓기. (이 자료는 그대로다, 유니티 Terrain Settings 의 Mesh Resolution 자리)
	// - 높이는 그리는 면(칸마다 삼각형 둘) 위에서 다시 읽는다. 그래서 해상도를 두 배, 네 배로 올리면 면이 꼭 그대로다. 레이어 무게는 부드럽게 다시 뽑고 칸마다의 합은 255 로 남는다. 구멍은 새 칸의 가운데가 든 칸을 따른다.
	// - isStretched 가 true(기본)면 땅 모양이 새 크기에 맞춰 늘고 줄어든다. false 면 미터가 그대로라 모양이 제자리에 남고, 넓어진 +x 와 +z 쪽은 가장자리의 높이와 무게가 이어지며, 좁아진 쪽은 잘린다.
	// - 그 위에 심은 것은 FoliageData.snapToSurface 로 새 높이에 다시 붙인다. 그리는 Terrain3D 와 충돌 모양은 새로 짓는다.
	//==============================================================================
	/**
	 * @param { object } [options] 바꿀 값. ({ resolution, width, depth, weightResolution (주지 않으면 resolution 과 같은 배율로), isStretched = true, heightScale = 1 (높이에 곱할 값), heightOffset = 0 (곱한 뒤 더할 미터) }, 주지 않은 칸은 지금 값)
	 * @returns { TerrainData | null } 새 지형 자료. (값이 맞지 않으면 null)
	 * @example <caption>두 배 촘촘하게, 그리고 옆으로 넓히기</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * terrainData.raiseHeights({ x: 20, z: 20, radius: 10, strength: 4 });
	 * const fineData = terrainData.createResized({ resolution: 129 });
	 * const wideData = terrainData.createResized({ resolution: 129, width: 128, depth: 128, isStretched: false });
	 * console.log(fineData.readHeight(20, 20), wideData.readHeight(20, 20), wideData.getWidth());
	 */
	createResized(options = {}) {
		const previousResolution = this.#resolution;
		const resolution = options.resolution !== undefined ? options.resolution : previousResolution;
		if (!isTerrainResolution(resolution)) {
			return null;
		}
		const width = options.width !== undefined ? options.width : this.#width;
		const depth = options.depth !== undefined ? options.depth : this.#depth;
		const scaledWeightResolution = System.Math.floor(this.#weightResolution * (resolution - 1) / (previousResolution - 1));
		const weightResolution = options.weightResolution !== undefined ? options.weightResolution : System.Math.min(System.Math.max(scaledWeightResolution, 1), TERRAIN_MAXIMUM_RESOLUTION);
		const heightScale = options.heightScale !== undefined ? options.heightScale : 1;
		const heightOffset = options.heightOffset !== undefined ? options.heightOffset : 0;
		const terrainData = TerrainData.create({ resolution: resolution, width: width, depth: depth, layerCount: this.#layerCount, weightResolution: weightResolution });
		if (terrainData === null || !System.Number.isFinite(heightScale) || !System.Number.isFinite(heightOffset)) {
			return null;
		}
		// 새 자료의 길이 1 이 앞 자료의 몇인지. (늘이면 크기의 비를 뺀 것, 촘촘함의 비만)
		const spanX = options.isStretched !== false ? 1 : width / this.#width;
		const spanZ = options.isStretched !== false ? 1 : depth / this.#depth;
		const lastPoint = previousResolution - 1;
		const pointRatio = lastPoint / (resolution - 1);
		for (let row = 0; row < resolution; ++row) {
			const gridZ = System.Math.min(row * pointRatio * spanZ, lastPoint);
			for (let column = 0; column < resolution; ++column) {
				const height = System.Math.fround(this.readGridHeight(System.Math.min(column * pointRatio * spanX, lastPoint), gridZ) * heightScale + heightOffset);
				if (!System.Number.isFinite(height)) {
					return null;
				}
				terrainData.#heights[row * resolution + column] = height;
			}
		}
		this.writeResizedWeights(terrainData, spanX, spanZ);
		if (this.#holes !== null) {
			for (let row = 0; row < resolution - 1; ++row) {
				const previousRow = System.Math.floor((row + 0.5) * pointRatio * spanZ);
				for (let column = 0; column < resolution - 1; ++column) {
					if (this.isHole(System.Math.floor((column + 0.5) * pointRatio * spanX), previousRow)) {
						terrainData.writeHoleCell(row * (resolution - 1) + column, true);
					}
				}
			}
		}
		return terrainData;
	}

	//==============================================================================
	// 새 자료의 무게를 다시 뽑아 쓰기. (칸 가운데끼리 부드럽게, 칸마다의 합은 255)
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 새 자료.
	 * @param { number } spanX 새 자료의 x 쪽 길이가 앞 자료의 몇 배를 덮는지.
	 * @param { number } spanZ 새 자료의 z 쪽 길이가 앞 자료의 몇 배를 덮는지.
	 * @private
	 */
	writeResizedWeights(terrainData, spanX, spanZ) {
		const previousResolution = this.#weightResolution;
		const weightResolution = terrainData.#weightResolution;
		if (previousResolution === weightResolution && spanX === 1 && spanZ === 1) {
			terrainData.#weights.set(this.#weights);
			return;
		}
		const lastTexel = previousResolution - 1;
		const texelRatio = previousResolution / weightResolution;
		const values = new System.Float64Array(TERRAIN_MAXIMUM_LAYERS);
		for (let row = 0; row < weightResolution; ++row) {
			const texelZ = System.Math.min(System.Math.max((row + 0.5) * texelRatio * spanZ - 0.5, 0), lastTexel);
			for (let column = 0; column < weightResolution; ++column) {
				const texelX = System.Math.min(System.Math.max((column + 0.5) * texelRatio * spanX - 0.5, 0), lastTexel);
				let sum = 0;
				for (let layer = 0; layer < this.#layerCount; ++layer) {
					values[layer] = this.readTexelWeight(layer, texelX, texelZ);
					sum += values[layer];
				}
				terrainData.writeSharedWeights(row * weightResolution + column, values, this.#layerCount, -1, sum, WEIGHT_TOTAL);
			}
		}
	}

	//==============================================================================
	// 두 네모를 두르는 네모. (정적, 붓질 하나가 여러 번 바꾼 네모를 모을 때)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } first 네모.
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } second 네모.
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 두른 네모. (둘 다 null 이면 null)
	 * @example <caption>두 번 바꾼 네모 모으기</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const region = TerrainData.uniteRegions({ column: 0, row: 0, columnCount: 2, rowCount: 2 }, { column: 4, row: 1, columnCount: 1, rowCount: 3 });
	 * console.log(region.columnCount, region.rowCount);
	 */
	static uniteRegions(first, second) {
		if (first === null) {
			return second;
		}
		if (second === null) {
			return first;
		}
		const column = System.Math.min(first.column, second.column);
		const row = System.Math.min(first.row, second.row);
		return {
			column: column,
			row: row,
			columnCount: System.Math.max(first.column + first.columnCount, second.column + second.columnCount) - column,
			rowCount: System.Math.max(first.row + first.rowCount, second.row + second.rowCount) - row,
		};
	}

	//==============================================================================
	// 높이 격자 한 변의 점 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 점 수. (2^n + 1)
	 */
	getResolution() {
		return this.#resolution;
	}

	//==============================================================================
	// x 쪽 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 미터.
	 */
	getWidth() {
		return this.#width;
	}

	//==============================================================================
	// z 쪽 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 미터.
	 */
	getDepth() {
		return this.#depth;
	}

	//==============================================================================
	// x 쪽 점 사이 거리 반환.
	//==============================================================================
	/**
	 * @returns { number } 미터.
	 */
	getCellWidth() {
		return this.#width / (this.#resolution - 1);
	}

	//==============================================================================
	// z 쪽 점 사이 거리 반환.
	//==============================================================================
	/**
	 * @returns { number } 미터.
	 */
	getCellDepth() {
		return this.#depth / (this.#resolution - 1);
	}

	//==============================================================================
	// 레이어 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 레이어 수. (1 ~ 16)
	 */
	getLayerCount() {
		return this.#layerCount;
	}

	//==============================================================================
	// 무게 그림 한 변의 칸 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 칸 수.
	 */
	getWeightResolution() {
		return this.#weightResolution;
	}

	//==============================================================================
	// 무게 그림의 장 수 반환. (한 장이 레이어 넷)
	//==============================================================================
	/**
	 * @returns { number } 장 수.
	 */
	getWeightSliceCount() {
		return readSliceCount(this.#layerCount);
	}

	//==============================================================================
	// 높이 전체 반환. (쥔 배열 그대로, 그 자리에서 고쳤으면 바뀐 네모를 Terrain3D.updateHeights 에 스스로 넘긴다)
	//==============================================================================
	/**
	 * @returns { Float32Array } 높이. (점 (column, row) 는 row * resolution + column)
	 */
	getHeights() {
		return this.#heights;
	}

	//==============================================================================
	// 무게 전체 반환. (쥔 배열 그대로, 레이어 넷이 RGBA 한 장이고 장이 차례로 이어진다)
	//==============================================================================
	/**
	 * @returns { Uint8Array } 무게. (칸마다 레이어를 모두 더하면 255)
	 */
	getWeights() {
		return this.#weights;
	}

	//==============================================================================
	// 점의 높이 반환.
	//==============================================================================
	/**
	 * @param { number } column x 쪽 점 번호.
	 * @param { number } row z 쪽 점 번호.
	 * @returns { number } 높이. (밖이면 0)
	 */
	getHeight(column, row) {
		const resolution = this.#resolution;
		if (!(column >= 0 && column < resolution && row >= 0 && row < resolution)) {
			return 0;
		}
		return this.#heights[row * resolution + column];
	}

	//==============================================================================
	// 점의 높이 설정.
	//==============================================================================
	/**
	 * @param { number } column x 쪽 점 번호.
	 * @param { number } row z 쪽 점 번호.
	 * @param { number } height 높이. (미터)
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모. (밖이거나 f32 로 담을 수 있는 유한한 수가 아니면 null)
	 */
	setHeight(column, row, height) {
		const resolution = this.#resolution;
		if (!(column >= 0 && column < resolution && row >= 0 && row < resolution) || !isStorableHeight(height)) {
			return null;
		}
		this.#heights[row * resolution + column] = height;
		return { column: column, row: row, columnCount: 1, rowCount: 1 };
	}

	//==============================================================================
	// 네모의 높이 떠 두기. (되돌리기에 쓴다)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } } region 격자 안의 네모.
	 * @returns { Float32Array } 줄마다 이어 담은 높이.
	 * @example <caption>붓질을 되돌리기</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	 * const brush = { x: 16, z: 16, radius: 5, strength: 3 };
	 * const region = terrainData.readBrushRegion(brush);
	 * const savedHeights = terrainData.readHeights(region);
	 * terrainData.raiseHeights(brush);
	 * terrainData.writeHeights(region, savedHeights);
	 * console.log(terrainData.readHeight(16, 16));
	 */
	readHeights(region) {
		const heights = new System.Float32Array(region.columnCount * region.rowCount);
		for (let row = 0; row < region.rowCount; ++row) {
			const offset = (region.row + row) * this.#resolution + region.column;
			heights.set(this.#heights.subarray(offset, offset + region.columnCount), row * region.columnCount);
		}
		return heights;
	}

	//==============================================================================
	// 네모의 높이 쓰기.
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } } region 네모.
	 * @param { ArrayLike<number> } heights 줄마다 이어 담은 높이.
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모. (격자를 벗어나거나 수가 모자라거나 f32 로 담을 수 있는 유한한 수가 아닌 높이가 있으면 쓰지 않고 null)
	 */
	writeHeights(region, heights) {
		if (!this.isRegionInside(region, this.#resolution) || heights.length < region.columnCount * region.rowCount) {
			return null;
		}
		for (let index = 0; index < region.columnCount * region.rowCount; ++index) {
			if (!isStorableHeight(heights[index])) {
				return null;
			}
		}
		for (let row = 0; row < region.rowCount; ++row) {
			const offset = (region.row + row) * this.#resolution + region.column;
			for (let column = 0; column < region.columnCount; ++column) {
				this.#heights[offset + column] = heights[row * region.columnCount + column];
			}
		}
		return region;
	}

	//==============================================================================
	// 네모의 무게 떠 두기. (되돌리기에 쓴다, 칸마다 장 수 x 4)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } } region 무게 그림 안의 네모.
	 * @returns { Uint8Array } 장마다 줄마다 이어 담은 무게. (장 하나가 columnCount x rowCount x 4)
	 */
	readWeights(region) {
		const sliceCount = this.getWeightSliceCount();
		const rowLength = region.columnCount * 4;
		const weights = new System.Uint8Array(rowLength * region.rowCount * sliceCount);
		for (let slice = 0; slice < sliceCount; ++slice) {
			for (let row = 0; row < region.rowCount; ++row) {
				const offset = this.readWeightOffset(region.column, region.row + row, slice);
				weights.set(this.#weights.subarray(offset, offset + rowLength), (slice * region.rowCount + row) * rowLength);
			}
		}
		return weights;
	}

	//==============================================================================
	// 네모의 무게 쓰기. (readWeights 의 꼴, 칸마다의 합은 255 여야 한다)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } } region 네모.
	 * @param { Uint8Array } weights readWeights 의 꼴.
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모. (그림을 벗어나거나 수가 모자라면 쓰지 않고 null)
	 */
	writeWeights(region, weights) {
		const sliceCount = this.getWeightSliceCount();
		const rowLength = region.columnCount * 4;
		if (!this.isRegionInside(region, this.#weightResolution) || weights.length < rowLength * region.rowCount * sliceCount) {
			return null;
		}
		for (let slice = 0; slice < sliceCount; ++slice) {
			for (let row = 0; row < region.rowCount; ++row) {
				const source = (slice * region.rowCount + row) * rowLength;
				this.#weights.set(weights.subarray(source, source + rowLength), this.readWeightOffset(region.column, region.row + row, slice));
			}
		}
		return region;
	}

	//==============================================================================
	// 뚫린 칸이 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } 하나라도 있으면 true.
	 */
	hasHoles() {
		return this.#holeCount > 0;
	}

	//==============================================================================
	// 구멍 전체 반환. (쥔 배열 그대로, 고치는 것은 setHole, writeHoles, paintHoles 로 한다)
	//==============================================================================
	/**
	 * @returns { Uint8Array | null } 칸마다 하나, 뚫렸으면 1. (칸 (column, row) 는 row * (resolution - 1) + column, 뚫린 칸이 없으면 null)
	 */
	getHoles() {
		return this.#holes;
	}

	//==============================================================================
	// 칸이 뚫렸는지.
	//==============================================================================
	/**
	 * @param { number } column x 쪽 칸 번호. (0 ~ resolution - 2)
	 * @param { number } row z 쪽 칸 번호.
	 * @returns { boolean } 뚫렸으면 true. (밖이면 false)
	 */
	isHole(column, row) {
		const cellCount = this.#resolution - 1;
		return this.#holes !== null && column >= 0 && column < cellCount && row >= 0 && row < cellCount && this.#holes[row * cellCount + column] === 1;
	}

	//==============================================================================
	// 자리가 뚫렸는지. (그 자리에 땅의 면이 없는지)
	//==============================================================================
	/**
	 * @param { number } x 지형 기준 x. (미터)
	 * @param { number } z 지형 기준 z. (미터)
	 * @returns { boolean } 뚫렸으면 true. (지형 밖이면 false)
	 * @example <caption>지하로 들어가는 자리인지</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * terrainData.paintHoles({ x: 32, z: 32, radius: 3 });
	 * console.log(terrainData.isHoleAt(32, 32), terrainData.isHoleAt(10, 10));
	 */
	isHoleAt(x, z) {
		if (this.#holes === null || !this.contains(x, z)) {
			return false;
		}
		const lastCell = this.#resolution - 2;
		return this.isHole(System.Math.min(System.Math.floor(x / this.#width * (this.#resolution - 1)), lastCell), System.Math.min(System.Math.floor(z / this.#depth * (this.#resolution - 1)), lastCell));
	}

	//==============================================================================
	// 칸 하나 뚫거나 메우기.
	//==============================================================================
	/**
	 * @param { number } column x 쪽 칸 번호. (0 ~ resolution - 2)
	 * @param { number } row z 쪽 칸 번호.
	 * @param { boolean } [isHole] 뚫으면 true, 메우면 false. (기본 true)
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 칸의 네모. (Terrain3D.updateHoles 에 넘긴다, 밖이면 null)
	 */
	setHole(column, row, isHole = true) {
		const cellCount = this.#resolution - 1;
		if (!System.Number.isInteger(column) || !System.Number.isInteger(row) || column < 0 || column >= cellCount || row < 0 || row >= cellCount) {
			return null;
		}
		this.writeHoleCell(row * cellCount + column, isHole);
		return { column: column, row: row, columnCount: 1, rowCount: 1 };
	}

	//==============================================================================
	// 네모의 구멍 떠 두기. (되돌리기에 쓴다)
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } } region 칸의 네모.
	 * @returns { Uint8Array } 줄마다 이어 담은 구멍. (뚫렸으면 1)
	 */
	readHoles(region) {
		const holes = new System.Uint8Array(region.columnCount * region.rowCount);
		for (let row = 0; row < region.rowCount; ++row) {
			for (let column = 0; column < region.columnCount; ++column) {
				holes[row * region.columnCount + column] = this.isHole(region.column + column, region.row + row) ? 1 : 0;
			}
		}
		return holes;
	}

	//==============================================================================
	// 네모의 구멍 쓰기.
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } } region 칸의 네모.
	 * @param { ArrayLike<number> } holes 줄마다 이어 담은 구멍. (0 이 아니면 뚫는다)
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모. (격자를 벗어나거나 수가 모자라면 쓰지 않고 null)
	 */
	writeHoles(region, holes) {
		const cellCount = this.#resolution - 1;
		if (!this.isRegionInside(region, cellCount) || holes.length < region.columnCount * region.rowCount) {
			return null;
		}
		for (let row = 0; row < region.rowCount; ++row) {
			for (let column = 0; column < region.columnCount; ++column) {
				this.writeHoleCell((region.row + row) * cellCount + region.column + column, holes[row * region.columnCount + column] !== 0);
			}
		}
		return region;
	}

	//==============================================================================
	// 칸 하나의 구멍 쓰기. (처음 뚫을 때 배열을 짓고, 마지막 구멍을 메우면 버린다)
	//==============================================================================
	/**
	 * @param { number } cell 칸 번호.
	 * @param { boolean } isHole 뚫을지.
	 * @returns { boolean } 바뀌었으면 true.
	 * @private
	 */
	writeHoleCell(cell, isHole) {
		if (this.#holes === null) {
			if (!isHole) {
				return false;
			}
			this.#holes = new System.Uint8Array((this.#resolution - 1) * (this.#resolution - 1));
		}
		if ((this.#holes[cell] !== 0) === isHole) {
			return false;
		}
		this.#holes[cell] = isHole ? 1 : 0;
		this.#holeCount += isHole ? 1 : -1;
		if (this.#holeCount === 0) {
			this.#holes = null;
		}
		return true;
	}

	//==============================================================================
	// 레이어 수 바꾸기. (늘리면 새 레이어의 무게는 0, 줄이면 빠진 레이어의 몫을 남은 레이어가 나눠 갖는다)
	// - 줄여서 남은 무게가 없는 칸은 레이어 0 이 덮는다.
	//==============================================================================
	/**
	 * @param { number } layerCount 레이어 수. (1 ~ 16, 아니면 무시한다)
	 * @returns { boolean } 바꿨으면 true. (장 수가 달라질 수 있으니 Terrain3D.updateWeights 를 네모 없이 부른다)
	 */
	setLayerCount(layerCount) {
		if (!System.Number.isInteger(layerCount) || layerCount < 1 || layerCount > TERRAIN_MAXIMUM_LAYERS || layerCount === this.#layerCount) {
			return false;
		}
		const previousWeights = this.#weights;
		const previousLayerCount = this.#layerCount;
		const texelCount = this.#weightResolution * this.#weightResolution;
		this.#layerCount = layerCount;
		this.#weights = new System.Uint8Array(texelCount * 4 * readSliceCount(layerCount));
		const keptCount = System.Math.min(previousLayerCount, layerCount);
		const values = new System.Float64Array(TERRAIN_MAXIMUM_LAYERS);
		for (let texel = 0; texel < texelCount; ++texel) {
			let sum = 0;
			for (let layer = 0; layer < keptCount; ++layer) {
				values[layer] = previousWeights[((layer >> 2) * texelCount + texel) * 4 + (layer & 3)];
				sum += values[layer];
			}
			if (sum === 0) {
				this.#weights[texel * 4] = WEIGHT_TOTAL;
				continue;
			}
			this.writeSharedWeights(texel, values, keptCount, -1, sum, WEIGHT_TOTAL);
		}
		return true;
	}

	//==============================================================================
	// 레이어 하나 빼기. (뒤의 레이어가 한 칸씩 당겨지고, 빠진 몫은 남은 레이어가 나눠 갖는다)
	// - 빠진 레이어만 덮던 칸은 레이어 0 이 덮는다.
	//==============================================================================
	/**
	 * @param { number } layerIndex 뺄 레이어 번호.
	 * @returns { boolean } 뺐으면 true. (없는 번호이거나 레이어가 하나뿐이면 false, Terrain3D.updateWeights 를 네모 없이 부른다)
	 * @example <caption>가운데 레이어를 빼기</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 9, width: 8, depth: 8, layerCount: 3 });
	 * terrainData.paintLayer({ x: 4, z: 4, radius: 2 }, 2);
	 * terrainData.removeLayer(1);
	 * console.log(terrainData.getLayerCount(), terrainData.readDominantLayer(4, 4));
	 */
	removeLayer(layerIndex) {
		const previousLayerCount = this.#layerCount;
		if (!System.Number.isInteger(layerIndex) || layerIndex < 0 || layerIndex >= previousLayerCount || previousLayerCount === 1) {
			return false;
		}
		const previousWeights = this.#weights;
		const texelCount = this.#weightResolution * this.#weightResolution;
		const layerCount = previousLayerCount - 1;
		this.#layerCount = layerCount;
		this.#weights = new System.Uint8Array(texelCount * 4 * readSliceCount(layerCount));
		const values = new System.Float64Array(TERRAIN_MAXIMUM_LAYERS);
		for (let texel = 0; texel < texelCount; ++texel) {
			let sum = 0;
			for (let layer = 0; layer < layerCount; ++layer) {
				const previousLayer = layer < layerIndex ? layer : layer + 1;
				values[layer] = previousWeights[((previousLayer >> 2) * texelCount + texel) * 4 + (previousLayer & 3)];
				sum += values[layer];
			}
			if (sum === 0) {
				this.#weights[texel * 4] = WEIGHT_TOTAL;
				continue;
			}
			this.writeSharedWeights(texel, values, layerCount, -1, sum, WEIGHT_TOTAL);
		}
		return true;
	}

	//==============================================================================
	// 지형 안의 자리인지.
	//==============================================================================
	/**
	 * @param { number } x 지형 기준 x. (미터)
	 * @param { number } z 지형 기준 z. (미터)
	 * @returns { boolean } 가장자리를 포함해 안이면 true.
	 */
	contains(x, z) {
		return x >= 0 && x <= this.#width && z >= 0 && z <= this.#depth;
	}

	//==============================================================================
	// 자리의 높이 읽기. (그리는 면과 같은 삼각형 위의 높이, 밖이면 가장 가까운 가장자리)
	//==============================================================================
	/**
	 * @param { number } x 지형 기준 x. (미터)
	 * @param { number } z 지형 기준 z. (미터)
	 * @returns { number } 높이. (미터)
	 * @example <caption>칸 가운데의 높이</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 3, width: 2, depth: 2 });
	 * terrainData.setHeight(1, 1, 4);
	 * console.log(terrainData.readHeight(0.5, 0.5));
	 */
	readHeight(x, z) {
		return this.readGridHeight(clampUnit(x / this.#width) * (this.#resolution - 1), clampUnit(z / this.#depth) * (this.#resolution - 1));
	}

	//==============================================================================
	// 격자 자리의 높이 읽기. (점의 번호로 잰 자리, 칸마다 삼각형 둘)
	//==============================================================================
	/**
	 * @param { number } gridX 0 ~ resolution - 1.
	 * @param { number } gridZ 0 ~ resolution - 1.
	 * @returns { number } 높이.
	 * @private
	 */
	readGridHeight(gridX, gridZ) {
		const resolution = this.#resolution;
		const column = System.Math.min(System.Math.floor(gridX), resolution - 2);
		const row = System.Math.min(System.Math.floor(gridZ), resolution - 2);
		const offsetX = gridX - column;
		const offsetZ = gridZ - row;
		const offset = row * resolution + column;
		const heights = this.#heights;
		const first = heights[offset];
		const last = heights[offset + resolution + 1];
		if (offsetZ >= offsetX) {
			const corner = heights[offset + resolution];
			return first + (last - corner) * offsetX + (corner - first) * offsetZ;
		}
		const corner = heights[offset + 1];
		return first + (corner - first) * offsetX + (last - corner) * offsetZ;
	}

	//==============================================================================
	// 점의 노멀 쓰기. (이웃 네 점의 높이 차, 가장자리는 안쪽 이웃과의 차)
	//==============================================================================
	/**
	 * @param { number } column x 쪽 점 번호.
	 * @param { number } row z 쪽 점 번호.
	 * @param { { [index: number]: number } } target 쓸 곳.
	 * @param { number } offset 쓸 자리. (x, y, z 셋)
	 */
	writeVertexNormal(column, row, target, offset) {
		const resolution = this.#resolution;
		const heights = this.#heights;
		const left = System.Math.max(column - 1, 0);
		const right = System.Math.min(column + 1, resolution - 1);
		const top = System.Math.max(row - 1, 0);
		const bottom = System.Math.min(row + 1, resolution - 1);
		const slopeX = (heights[row * resolution + right] - heights[row * resolution + left]) / ((right - left) * this.getCellWidth());
		const slopeZ = (heights[bottom * resolution + column] - heights[top * resolution + column]) / ((bottom - top) * this.getCellDepth());
		const inverseLength = 1 / System.Math.sqrt(slopeX * slopeX + slopeZ * slopeZ + 1);
		target[offset] = -slopeX * inverseLength;
		target[offset + 1] = inverseLength;
		target[offset + 2] = -slopeZ * inverseLength;
	}

	//==============================================================================
	// 자리의 노멀 읽기. (네 점의 노멀을 부드럽게 섞은 것, 밖이면 가장 가까운 가장자리)
	//==============================================================================
	/**
	 * @param { number } x 지형 기준 x. (미터)
	 * @param { number } z 지형 기준 z. (미터)
	 * @returns { Vector3 } 길이 1 의 위쪽 노멀.
	 * @example <caption>평평한 땅의 노멀</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const normal = TerrainData.create({ resolution: 17 }).readNormal(10, 10);
	 * console.log(normal.y);
	 */
	readNormal(x, z) {
		const resolution = this.#resolution;
		const gridX = clampUnit(x / this.#width) * (resolution - 1);
		const gridZ = clampUnit(z / this.#depth) * (resolution - 1);
		const column = System.Math.min(System.Math.floor(gridX), resolution - 2);
		const row = System.Math.min(System.Math.floor(gridZ), resolution - 2);
		const offsetX = gridX - column;
		const offsetZ = gridZ - row;
		const corner = [0, 0, 0];
		const sum = [0, 0, 0];
		for (let index = 0; index < 4; ++index) {
			const cornerX = index & 1;
			const cornerZ = index >> 1;
			const amount = (cornerX === 1 ? offsetX : 1 - offsetX) * (cornerZ === 1 ? offsetZ : 1 - offsetZ);
			this.writeVertexNormal(column + cornerX, row + cornerZ, corner, 0);
			sum[0] += corner[0] * amount;
			sum[1] += corner[1] * amount;
			sum[2] += corner[2] * amount;
		}
		const length = System.Math.sqrt(sum[0] * sum[0] + sum[1] * sum[1] + sum[2] * sum[2]);
		return Vector3.create(sum[0] / length, sum[1] / length, sum[2] / length);
	}

	//==============================================================================
	// 자리의 가파르기 읽기. (평평하면 0, 곧은 절벽에 가까울수록 90 도)
	//==============================================================================
	/**
	 * @param { number } x 지형 기준 x. (미터)
	 * @param { number } z 지형 기준 z. (미터)
	 * @returns { number } 라디안.
	 * @example <caption>30 도보다 완만한 풀밭에만 나무 심기</caption>
	 * import { TerrainData, SeededRandom } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * const seededRandom = new SeededRandom(7);
	 * const treeList = [];
	 * for (let index = 0; index < 100; ++index) {
	 * 	const x = seededRandom.nextRange(0, terrainData.getWidth());
	 * 	const z = seededRandom.nextRange(0, terrainData.getDepth());
	 * 	if (terrainData.readSlope(x, z) < Math.PI / 6 && terrainData.readLayerWeight(0, x, z) > 0.5) {
	 * 		treeList.push([x, terrainData.readHeight(x, z), z]);
	 * 	}
	 * }
	 * console.log(treeList.length);
	 */
	readSlope(x, z) {
		const normal = this.readNormal(x, z);
		return System.Math.acos(System.Math.min(normal.y, 1));
	}

	//==============================================================================
	// 칸의 레이어 무게 반환.
	//==============================================================================
	/**
	 * @param { number } layerIndex 레이어 번호.
	 * @param { number } column 무게 그림의 x 쪽 칸 번호.
	 * @param { number } row 무게 그림의 z 쪽 칸 번호.
	 * @returns { number } 0 ~ 255. (밖이면 0)
	 */
	getLayerWeight(layerIndex, column, row) {
		const weightResolution = this.#weightResolution;
		if (!(layerIndex >= 0 && layerIndex < this.#layerCount) || !(column >= 0 && column < weightResolution && row >= 0 && row < weightResolution)) {
			return 0;
		}
		return this.#weights[this.readWeightOffset(column, row, layerIndex >> 2) + (layerIndex & 3)];
	}

	//==============================================================================
	// 자리의 레이어 무게 읽기. (칸 가운데끼리 부드럽게, 셰이더가 읽는 값과 같은 꼴)
	//==============================================================================
	/**
	 * @param { number } layerIndex 레이어 번호.
	 * @param { number } x 지형 기준 x. (미터)
	 * @param { number } z 지형 기준 z. (미터)
	 * @returns { number } 0 ~ 1. (모든 레이어를 더하면 1)
	 */
	readLayerWeight(layerIndex, x, z) {
		const lastTexel = this.#weightResolution - 1;
		const texelX = System.Math.min(System.Math.max(x / this.#width * this.#weightResolution - 0.5, 0), lastTexel);
		const texelZ = System.Math.min(System.Math.max(z / this.#depth * this.#weightResolution - 0.5, 0), lastTexel);
		return this.readTexelWeight(layerIndex, texelX, texelZ) / WEIGHT_TOTAL;
	}

	//==============================================================================
	// 무게 그림의 자리의 무게 읽기. (칸 가운데의 번호로 잰 자리, 네 칸을 부드럽게)
	//==============================================================================
	/**
	 * @param { number } layerIndex 레이어 번호.
	 * @param { number } texelX 0 ~ weightResolution - 1.
	 * @param { number } texelZ 0 ~ weightResolution - 1.
	 * @returns { number } 0 ~ 255.
	 * @private
	 */
	readTexelWeight(layerIndex, texelX, texelZ) {
		const lastTexel = this.#weightResolution - 1;
		const column = System.Math.floor(texelX);
		const row = System.Math.floor(texelZ);
		const blendX = texelX - column;
		const blendZ = texelZ - row;
		const nextColumn = System.Math.min(column + 1, lastTexel);
		const nextRow = System.Math.min(row + 1, lastTexel);
		const top = this.getLayerWeight(layerIndex, column, row) * (1 - blendX) + this.getLayerWeight(layerIndex, nextColumn, row) * blendX;
		const bottom = this.getLayerWeight(layerIndex, column, nextRow) * (1 - blendX) + this.getLayerWeight(layerIndex, nextColumn, nextRow) * blendX;
		return top * (1 - blendZ) + bottom * blendZ;
	}

	//==============================================================================
	// 자리에서 가장 짙은 레이어 읽기. (발소리, 먼지, 뿌리기를 가를 때)
	//==============================================================================
	/**
	 * @param { number } x 지형 기준 x. (미터)
	 * @param { number } z 지형 기준 z. (미터)
	 * @returns { number } 레이어 번호. (같으면 앞의 것)
	 */
	readDominantLayer(x, z) {
		let dominantLayer = 0;
		let dominantWeight = -1;
		for (let layer = 0; layer < this.#layerCount; ++layer) {
			const weight = this.readLayerWeight(layer, x, z);
			if (weight > dominantWeight) {
				dominantLayer = layer;
				dominantWeight = weight;
			}
		}
		return dominantLayer;
	}

	//==============================================================================
	// 광선으로 맞히기. (위에서 내려오는 쪽만, 처음 맞은 자리)
	// - 광선을 칸의 가장자리와 대각선마다 끊어 가며 높이와의 차가 0 을 지나는 곳을 찾는다. 이웃한 칸이 같은 점을 나눠 봐서 틈으로 새지 않는다.
	// - 뚫린 칸은 지나간다. (땅 밑으로 내려간 광선은 땅을 아래에서 위로 지나는 것이라 다시 맞지 않는다)
	//==============================================================================
	/**
	 * @param { Vector3 } origin 지형 기준 시작 자리.
	 * @param { Vector3 } direction 방향. (길이는 상관없다)
	 * @param { number } [maximumDistance] 볼 거리. (미터, 기본 끝없이)
	 * @returns { { distance: number, position: Vector3, normal: Vector3 } | null } 맞은 거리와 자리와 노멀. (지형 기준, 맞지 않으면 null)
	 * @example <caption>곧게 내려다보기</caption>
	 * import { TerrainData, Vector3 } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 17, width: 16, depth: 16 });
	 * const hit = terrainData.raycast(Vector3.create(8, 10, 8), Vector3.create(0, -1, 0));
	 * console.log(hit.distance, hit.position.y);
	 */
	raycast(origin, direction, maximumDistance = System.Infinity) {
		return this.raycastSurface(origin, direction, maximumDistance, false);
	}

	//==============================================================================
	// 구멍도 막힌 땅으로 보고 광선으로 맞히기. (뚫린 자리를 메우는 붓처럼 구멍이 있는 자리를 집을 때)
	//==============================================================================
	/**
	 * @param { Vector3 } origin 지형 기준 시작 자리.
	 * @param { Vector3 } direction 방향. (길이는 상관없다)
	 * @param { number } [maximumDistance] 볼 거리. (미터, 기본 끝없이)
	 * @returns { { distance: number, position: Vector3, normal: Vector3 } | null } raycast 와 같은 것.
	 * @example <caption>구멍을 집어 메우기</caption>
	 * import { TerrainData, Vector3 } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 17, width: 16, depth: 16 });
	 * terrainData.paintHoles({ x: 8, z: 8, radius: 2 });
	 * const { position } = terrainData.raycastIncludingHoles(Vector3.create(8, 10, 8), Vector3.create(0, -1, 0));
	 * terrainData.paintHoles({ x: position.x, z: position.z, radius: 3 }, false);
	 * console.log(terrainData.hasHoles());
	 */
	raycastIncludingHoles(origin, direction, maximumDistance = System.Infinity) {
		return this.raycastSurface(origin, direction, maximumDistance, true);
	}

	//==============================================================================
	// 광선으로 맞히기의 본체.
	//==============================================================================
	/**
	 * @param { Vector3 } origin 지형 기준 시작 자리.
	 * @param { Vector3 } direction 방향.
	 * @param { number } maximumDistance 볼 거리.
	 * @param { boolean } isHoleIncluded 뚫린 칸도 맞힐지.
	 * @returns { { distance: number, position: Vector3, normal: Vector3 } | null }
	 * @private
	 */
	raycastSurface(origin, direction, maximumDistance, isHoleIncluded) {
		const directionLength = System.Math.sqrt(direction.x * direction.x + direction.y * direction.y + direction.z * direction.z);
		if (!(directionLength > 0) || !System.Number.isFinite(directionLength)) {
			return null;
		}
		const ray = {
			originX: origin.x,
			originY: origin.y,
			originZ: origin.z,
			directionX: direction.x / directionLength,
			directionY: direction.y / directionLength,
			directionZ: direction.z / directionLength,
		};
		// 지형의 네모(x, z) 안에 드는 거리.
		let enterDistance = 0;
		let exitDistance = maximumDistance;
		for (const [start, step, size] of [[ray.originX, ray.directionX, this.#width], [ray.originZ, ray.directionZ, this.#depth]]) {
			if (step === 0) {
				if (start < 0 || start > size) {
					return null;
				}
				continue;
			}
			const first = -start / step;
			const second = (size - start) / step;
			enterDistance = System.Math.max(enterDistance, System.Math.min(first, second));
			exitDistance = System.Math.min(exitDistance, System.Math.max(first, second));
		}
		if (!(enterDistance <= exitDistance)) {
			return null;
		}
		if (ray.directionX === 0 && ray.directionZ === 0) {
			const drop = ray.originY - this.readHeight(ray.originX, ray.originZ);
			return ray.directionY < 0 && drop >= 0 && drop <= maximumDistance && (isHoleIncluded || !this.isHoleAt(ray.originX, ray.originZ)) ? this.createRaycastHit(ray, drop) : null;
		}
		return this.raycastCells(ray, enterDistance, exitDistance, isHoleIncluded);
	}

	//==============================================================================
	// 광선이 지나는 칸을 차례로 보기.
	//==============================================================================
	/**
	 * @param { object } ray 방향의 길이가 1 인 광선.
	 * @param { number } enterDistance 들어가는 거리.
	 * @param { number } exitDistance 나가는 거리.
	 * @param { boolean } isHoleIncluded 뚫린 칸도 맞힐지.
	 * @returns { { distance: number, position: Vector3, normal: Vector3 } | null }
	 * @private
	 */
	raycastCells(ray, enterDistance, exitDistance, isHoleIncluded) {
		const cellWidth = this.getCellWidth();
		const cellDepth = this.getCellDepth();
		const lastCell = this.#resolution - 2;
		const gridX = (ray.originX + ray.directionX * enterDistance) / cellWidth;
		const gridZ = (ray.originZ + ray.directionZ * enterDistance) / cellDepth;
		let column = System.Math.min(System.Math.max(System.Math.floor(gridX), 0), lastCell);
		let row = System.Math.min(System.Math.max(System.Math.floor(gridZ), 0), lastCell);
		let distance = enterDistance;
		let gap = this.readRayGap(ray, distance);
		while (true) {
			// 이 칸을 나가는 거리.
			const distanceX = ray.directionX !== 0 ? ((column + (ray.directionX > 0 ? 1 : 0)) * cellWidth - ray.originX) / ray.directionX : System.Infinity;
			const distanceZ = ray.directionZ !== 0 ? ((row + (ray.directionZ > 0 ? 1 : 0)) * cellDepth - ray.originZ) / ray.directionZ : System.Infinity;
			const nextDistance = System.Math.max(System.Math.min(distanceX, distanceZ, exitDistance), distance);
			// 대각선을 지나는 거리. (칸 안의 x 몫과 z 몫이 같아지는 곳)
			const diagonalStep = ray.directionX / cellWidth - ray.directionZ / cellDepth;
			const diagonalDistance = diagonalStep !== 0 ? ((column - row) - (ray.originX / cellWidth - ray.originZ / cellDepth)) / diagonalStep : -1;
			for (const stopDistance of diagonalDistance > distance && diagonalDistance < nextDistance ? [diagonalDistance, nextDistance] : [nextDistance]) {
				const nextGap = this.readRayGap(ray, stopDistance);
				if (gap >= 0 && nextGap < 0 && (isHoleIncluded || !this.isHole(column, row))) {
					return this.createRaycastHit(ray, distance + (stopDistance - distance) * gap / (gap - nextGap));
				}
				distance = stopDistance;
				gap = nextGap;
			}
			if (nextDistance >= exitDistance) {
				return null;
			}
			if (distanceX <= distanceZ) {
				column += ray.directionX > 0 ? 1 : -1;
			}
			if (distanceZ <= distanceX) {
				row += ray.directionZ > 0 ? 1 : -1;
			}
			if (column < 0 || column > lastCell || row < 0 || row > lastCell) {
				return null;
			}
		}
	}

	//==============================================================================
	// 광선 위의 자리와 땅의 높이 차. (위면 양수)
	//==============================================================================
	/**
	 * @param { object } ray
	 * @param { number } distance
	 * @returns { number }
	 * @private
	 */
	readRayGap(ray, distance) {
		return ray.originY + ray.directionY * distance - this.readHeight(ray.originX + ray.directionX * distance, ray.originZ + ray.directionZ * distance);
	}

	//==============================================================================
	// 맞은 결과 짓기.
	//==============================================================================
	/**
	 * @param { object } ray
	 * @param { number } distance
	 * @returns { { distance: number, position: Vector3, normal: Vector3 } }
	 * @private
	 */
	createRaycastHit(ray, distance) {
		const x = ray.originX + ray.directionX * distance;
		const z = ray.originZ + ray.directionZ * distance;
		return { distance: distance, position: Vector3.create(x, this.readHeight(x, z), z), normal: this.readNormal(x, z) };
	}

	//==============================================================================
	// 붓이 닿는 높이 점의 네모. (편집 앞에 떠 둘 때)
	//==============================================================================
	/**
	 * @param { object } brush 붓. ({ x, z, radius, strength, falloff })
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 네모. (지형 밖이거나 쓸 수 없는 붓이면 null)
	 */
	readBrushRegion(brush) {
		const values = readBrush(brush);
		if (values === null) {
			return null;
		}
		const cellWidth = this.getCellWidth();
		const cellDepth = this.getCellDepth();
		return createRegion(System.Math.ceil((values.x - values.radius) / cellWidth), System.Math.ceil((values.z - values.radius) / cellDepth), System.Math.floor((values.x + values.radius) / cellWidth), System.Math.floor((values.z + values.radius) / cellDepth), this.#resolution);
	}

	//==============================================================================
	// 붓이 닿는 무게 칸의 네모. (칠하기 앞에 떠 둘 때)
	//==============================================================================
	/**
	 * @param { object } brush 붓. ({ x, z, radius, strength, falloff })
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 네모. (지형 밖이거나 쓸 수 없는 붓이면 null)
	 */
	readBrushWeightRegion(brush) {
		const values = readBrush(brush);
		if (values === null) {
			return null;
		}
		const texelWidth = this.#width / this.#weightResolution;
		const texelDepth = this.#depth / this.#weightResolution;
		return createRegion(System.Math.ceil((values.x - values.radius) / texelWidth - 0.5), System.Math.ceil((values.z - values.radius) / texelDepth - 0.5), System.Math.floor((values.x + values.radius) / texelWidth - 0.5), System.Math.floor((values.z + values.radius) / texelDepth - 0.5), this.#weightResolution);
	}

	//==============================================================================
	// 붓이 닿는 칸의 네모. (구멍을 뚫기 앞에 떠 둘 때)
	//==============================================================================
	/**
	 * @param { object } brush 붓. ({ x, z, radius })
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 네모. (지형 밖이거나 쓸 수 없는 붓이면 null)
	 */
	readBrushHoleRegion(brush) {
		const values = readBrush(brush);
		if (values === null) {
			return null;
		}
		const centerX = values.x / this.getCellWidth();
		const centerZ = values.z / this.getCellDepth();
		const radiusX = values.radius / this.getCellWidth();
		const radiusZ = values.radius / this.getCellDepth();
		// 칸보다 작은 붓도 가운데가 든 칸에는 닿는다.
		return createRegion(System.Math.min(System.Math.ceil(centerX - radiusX - 0.5), System.Math.floor(centerX)), System.Math.min(System.Math.ceil(centerZ - radiusZ - 0.5), System.Math.floor(centerZ)), System.Math.max(System.Math.floor(centerX + radiusX - 0.5), System.Math.floor(centerX)), System.Math.max(System.Math.floor(centerZ + radiusZ - 0.5), System.Math.floor(centerZ)), this.#resolution - 1);
	}

	//==============================================================================
	// 구멍 뚫기와 메우기. (칸의 가운데가 붓의 원 안에 들면, 칸보다 작은 붓이면 붓의 가운데가 든 칸)
	//==============================================================================
	/**
	 * @param { object } brush 붓. ({ x, z, radius (미터) }, strength 와 falloff 는 쓰지 않는다)
	 * @param { boolean } [isHole] 뚫으면 true, 메우면 false. (기본 true)
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 칸의 네모. (Terrain3D.updateHoles 에 넘긴다, 바뀐 칸이 없으면 null)
	 * @example <caption>동굴의 입구를 뚫고 저장하기</caption>
	 * import { TerrainData, Vector3 } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * const region = terrainData.paintHoles({ x: 32, z: 32, radius: 3 });
	 * const hit = terrainData.raycast(Vector3.create(32, 10, 32), Vector3.create(0, -1, 0));
	 * console.log(region.columnCount, hit === null, TerrainData.createFromBytes(terrainData.writeBytes()).hasHoles());
	 */
	paintHoles(brush, isHole = true) {
		const values = readBrush(brush);
		const region = this.readBrushHoleRegion(brush);
		if (region === null) {
			return null;
		}
		const cellCount = this.#resolution - 1;
		const cellWidth = this.getCellWidth();
		const cellDepth = this.getCellDepth();
		const centerColumn = System.Math.floor(values.x / cellWidth);
		const centerRow = System.Math.floor(values.z / cellDepth);
		let isChanged = false;
		for (let row = region.row; row < region.row + region.rowCount; ++row) {
			for (let column = region.column; column < region.column + region.columnCount; ++column) {
				const deltaX = (column + 0.5) * cellWidth - values.x;
				const deltaZ = (row + 0.5) * cellDepth - values.z;
				if (deltaX * deltaX + deltaZ * deltaZ <= values.radius * values.radius || (column === centerColumn && row === centerRow)) {
					isChanged = this.writeHoleCell(row * cellCount + column, isHole) || isChanged;
				}
			}
		}
		return isChanged ? region : null;
	}

	//==============================================================================
	// 높이의 범위 읽기.
	//==============================================================================
	/**
	 * @returns { { minimum: number, maximum: number } } 가장 낮은 높이와 가장 높은 높이. (미터)
	 * @example <caption>가장 높은 곳을 100 미터로 맞추기</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * terrainData.raiseHeights({ x: 32, z: 32, radius: 20, strength: 5 });
	 * const range = terrainData.readHeightRange();
	 * const tallData = terrainData.createResized({ heightScale: 100 / (range.maximum - range.minimum) });
	 * console.log(range.maximum, tallData.readHeightRange().maximum);
	 */
	readHeightRange() {
		let minimum = this.#heights[0];
		let maximum = this.#heights[0];
		for (const height of this.#heights) {
			minimum = System.Math.min(minimum, height);
			maximum = System.Math.max(maximum, height);
		}
		return { minimum: minimum, maximum: maximum };
	}

	//==============================================================================
	// 올리기와 내리기. (붓 가운데에서 strength 미터만큼, 음수면 내린다)
	//==============================================================================
	/**
	 * @param { object } brush 붓. ({ x, z, radius (미터), strength = 1 (미터), falloff = 0.5 (0 이면 가장자리까지 그대로, 1 이면 가운데부터 풀림) })
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모.
	 * @example <caption>언덕과 구덩이</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * terrainData.raiseHeights({ x: 20, z: 20, radius: 10, strength: 5 });
	 * terrainData.raiseHeights({ x: 44, z: 44, radius: 10, strength: -3 });
	 * console.log(terrainData.readHeight(20, 20), terrainData.readHeight(44, 44));
	 */
	raiseHeights(brush) {
		const values = readBrush(brush);
		return this.applyHeightBrush(brush, (height, mask) => height + values.strength * mask);
	}

	//==============================================================================
	// 부드럽게 하기. (둘레 아홉 점의 평균 쪽으로, 붓을 대기 전의 높이로 셈한다)
	//==============================================================================
	/**
	 * @param { object } brush 붓. (strength 는 한 번에 다가가는 몫 0 ~ 1)
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모.
	 */
	smoothHeights(brush) {
		const values = readBrush(brush);
		const region = this.readBrushRegion(brush);
		if (region === null) {
			return null;
		}
		const resolution = this.#resolution;
		// 붓보다 한 줄 넓게 떠 둔다. (이웃을 읽는 동안 고친 값이 섞이지 않게)
		const margin = createRegion(region.column - 1, region.row - 1, region.column + region.columnCount, region.row + region.rowCount, resolution);
		const savedHeights = this.readHeights(margin);
		const strength = clampUnit(values.strength);
		return this.applyHeightBrush(brush, (height, mask, column, row) => {
			let sum = 0;
			let count = 0;
			for (let neighborRow = System.Math.max(row - 1, 0); neighborRow <= System.Math.min(row + 1, resolution - 1); ++neighborRow) {
				for (let neighborColumn = System.Math.max(column - 1, 0); neighborColumn <= System.Math.min(column + 1, resolution - 1); ++neighborColumn) {
					sum += savedHeights[(neighborRow - margin.row) * margin.columnCount + neighborColumn - margin.column];
					count += 1;
				}
			}
			return height + (sum / count - height) * strength * mask;
		});
	}

	//==============================================================================
	// 평평하게 하기. (붓 안의 평균 높이 쪽으로, 평균은 가장자리 풀림만큼 덜 친다)
	//==============================================================================
	/**
	 * @param { object } brush 붓. (strength 는 한 번에 다가가는 몫 0 ~ 1)
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모.
	 */
	flattenHeights(brush) {
		let sum = 0;
		let maskSum = 0;
		this.applyHeightBrush(brush, (height, mask) => {
			sum += height * mask;
			maskSum += mask;
			return height;
		});
		if (!(maskSum > 0)) {
			return null;
		}
		return this.levelHeights(brush, sum / maskSum);
	}

	//==============================================================================
	// 정한 높이로 맞추기.
	//==============================================================================
	/**
	 * @param { object } brush 붓. (strength 는 한 번에 다가가는 몫 0 ~ 1)
	 * @param { number } targetHeight 맞출 높이. (미터)
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모.
	 * @example <caption>집터 닦기</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * terrainData.addHeightNoise({ x: 32, z: 32, radius: 40, strength: 3 }, 12, 5);
	 * terrainData.levelHeights({ x: 32, z: 32, radius: 10, falloff: 0.3 }, 2);
	 * console.log(terrainData.readHeight(32, 32));
	 */
	levelHeights(brush, targetHeight) {
		const values = readBrush(brush);
		if (values === null || !isStorableHeight(targetHeight)) {
			return null;
		}
		const strength = clampUnit(values.strength);
		return this.applyHeightBrush(brush, (height, mask) => height + (targetHeight - height) * strength * mask);
	}

	//==============================================================================
	// 노이즈 얹기. (네 옥타브의 기울기 노이즈, 같은 씨앗이면 붓을 옮겨도 이어진다)
	//==============================================================================
	/**
	 * @param { object } brush 붓. (strength 는 가장 큰 높이, 미터)
	 * @param { number } noiseSize 가장 큰 굴곡의 크기. (미터, 0 보다 커야 한다)
	 * @param { number } [seed] 씨앗. (정수)
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모.
	 */
	addHeightNoise(brush, noiseSize, seed = 0) {
		const values = readBrush(brush);
		if (values === null || !(noiseSize > 0) || !System.Number.isFinite(noiseSize)) {
			return null;
		}
		const cellWidth = this.getCellWidth();
		const cellDepth = this.getCellDepth();
		return this.applyHeightBrush(brush, (height, mask, column, row) => height + values.strength * mask * readFractalNoise(column * cellWidth / noiseSize, row * cellDepth / noiseSize, seed));
	}

	//==============================================================================
	// 레이어 칠하기. (그 레이어의 무게를 1 쪽으로, 나머지는 서로의 비율을 지키며 줄인다, 칸마다의 합은 늘 255)
	//==============================================================================
	/**
	 * @param { object } brush 붓. (strength 는 한 번에 다가가는 몫 0 ~ 1)
	 * @param { number } layerIndex 칠할 레이어 번호.
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 무게 그림에서 바뀐 네모. (Terrain3D.updateWeights 에 넘긴다)
	 * @example <caption>길 칠하기</caption>
	 * import { TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64, layerCount: 3 });
	 * let region = null;
	 * for (let x = 0; x <= 64; x += 2) {
	 * 	region = TerrainData.uniteRegions(region, terrainData.paintLayer({ x: x, z: 32, radius: 4 }, 2));
	 * }
	 * console.log(region.columnCount, terrainData.readDominantLayer(32, 32));
	 */
	paintLayer(brush, layerIndex) {
		const values = readBrush(brush);
		const region = this.readBrushWeightRegion(brush);
		if (region === null || !(layerIndex >= 0 && layerIndex < this.#layerCount)) {
			return null;
		}
		const strength = clampUnit(values.strength);
		const weightResolution = this.#weightResolution;
		const texelCount = weightResolution * weightResolution;
		const texelWidth = this.#width / weightResolution;
		const texelDepth = this.#depth / weightResolution;
		const layerValues = new System.Float64Array(TERRAIN_MAXIMUM_LAYERS);
		for (let row = region.row; row < region.row + region.rowCount; ++row) {
			for (let column = region.column; column < region.column + region.columnCount; ++column) {
				const amount = strength * readBrushMask(values, (column + 0.5) * texelWidth - values.x, (row + 0.5) * texelDepth - values.z);
				if (!(amount > 0)) {
					continue;
				}
				const texel = row * weightResolution + column;
				for (let layer = 0; layer < this.#layerCount; ++layer) {
					layerValues[layer] = this.#weights[((layer >> 2) * texelCount + texel) * 4 + (layer & 3)];
				}
				const previousWeight = layerValues[layerIndex];
				const remaining = WEIGHT_TOTAL - previousWeight;
				let increase = System.Math.floor(remaining * amount + 0.5);
				if (increase === 0 && remaining > 0 && amount >= PAINT_MINIMUM_STRENGTH) {
					increase = 1;
				}
				if (increase === 0) {
					continue;
				}
				this.#weights[((layerIndex >> 2) * texelCount + texel) * 4 + (layerIndex & 3)] = previousWeight + increase;
				this.writeSharedWeights(texel, layerValues, this.#layerCount, layerIndex, remaining, remaining - increase);
			}
		}
		return region;
	}

	//==============================================================================
	// 바이트로 내보내기. (판 번호가 있는 두 엔진 공통의 꼴, 리틀 엔디언, 클래스 머리말)
	//==============================================================================
	/**
	 * @returns { Uint8Array } 바이트.
	 */
	writeBytes() {
		const heights = this.#heights;
		const weightOffset = BYTES_HEADER_LENGTH + heights.length * 4;
		const holeOffset = weightOffset + this.#weights.length;
		const bytes = new System.Uint8Array(holeOffset + (this.#holes !== null ? System.Math.ceil(this.#holes.length / 8) : 0));
		const view = new System.DataView(bytes.buffer);
		bytes.set(BYTES_MAGIC, 0);
		view.setUint32(4, BYTES_VERSION, true);
		view.setUint32(8, this.#resolution, true);
		view.setUint32(12, this.#layerCount, true);
		view.setUint32(16, this.#weightResolution, true);
		view.setUint32(20, this.#holes !== null ? BYTES_FLAG_HOLES : 0, true);
		view.setFloat64(24, this.#width, true);
		view.setFloat64(32, this.#depth, true);
		for (let index = 0; index < heights.length; ++index) {
			view.setFloat32(BYTES_HEADER_LENGTH + index * 4, heights[index], true);
		}
		bytes.set(this.#weights, weightOffset);
		if (this.#holes !== null) {
			for (let cell = 0; cell < this.#holes.length; ++cell) {
				bytes[holeOffset + (cell >> 3)] |= this.#holes[cell] << (cell & 7);
			}
		}
		return bytes;
	}

	//==============================================================================
	// 붓이 닿는 점마다 높이 바꾸기. (새 높이가 f32 의 범위를 넘는 점은 그대로 둔다)
	//==============================================================================
	/**
	 * @param { object } brush 붓.
	 * @param { (height: number, mask: number, column: number, row: number) => number } readNextHeight 새 높이를 내는 함수.
	 * @returns { { column: number, row: number, columnCount: number, rowCount: number } | null } 바뀐 네모.
	 * @private
	 */
	applyHeightBrush(brush, readNextHeight) {
		const values = readBrush(brush);
		const region = this.readBrushRegion(brush);
		if (region === null) {
			return null;
		}
		const resolution = this.#resolution;
		const cellWidth = this.getCellWidth();
		const cellDepth = this.getCellDepth();
		for (let row = region.row; row < region.row + region.rowCount; ++row) {
			for (let column = region.column; column < region.column + region.columnCount; ++column) {
				const mask = readBrushMask(values, column * cellWidth - values.x, row * cellDepth - values.z);
				if (mask > 0) {
					const index = row * resolution + column;
					const nextHeight = readNextHeight(this.#heights[index], mask, column, row);
					if (isStorableHeight(nextHeight)) {
						this.#heights[index] = nextHeight;
					}
				}
			}
		}
		return region;
	}

	//==============================================================================
	// 남은 무게를 비율대로 나눠 쓰기. (쌓아 가며 반올림해 합이 꼭 맞는다)
	//==============================================================================
	/**
	 * @param { number } texel 칸 번호.
	 * @param { Float64Array } values 레이어마다의 앞 무게.
	 * @param { number } count 볼 레이어 수.
	 * @param { number } skippedLayer 건너뛸 레이어. (-1 이면 없음)
	 * @param { number } previousTotal 건너뛴 것을 뺀 앞 무게의 합.
	 * @param { number } nextTotal 나눌 합.
	 * @private
	 */
	writeSharedWeights(texel, values, count, skippedLayer, previousTotal, nextTotal) {
		const texelCount = this.#weightResolution * this.#weightResolution;
		let valueSum = 0;
		let writtenSum = 0;
		for (let layer = 0; layer < count; ++layer) {
			if (layer === skippedLayer) {
				continue;
			}
			valueSum += values[layer];
			const nextSum = System.Math.floor(valueSum * nextTotal / previousTotal + 0.5);
			this.#weights[((layer >> 2) * texelCount + texel) * 4 + (layer & 3)] = nextSum - writtenSum;
			writtenSum = nextSum;
		}
	}

	//==============================================================================
	// 무게 배열에서 칸이 시작하는 자리.
	//==============================================================================
	/**
	 * @param { number } column
	 * @param { number } row
	 * @param { number } slice
	 * @returns { number }
	 * @private
	 */
	readWeightOffset(column, row, slice) {
		const weightResolution = this.#weightResolution;
		return ((slice * weightResolution + row) * weightResolution + column) * 4;
	}

	//==============================================================================
	// 네모가 격자 안에 드는지.
	//==============================================================================
	/**
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } } region
	 * @param { number } count
	 * @returns { boolean }
	 * @private
	 */
	isRegionInside(region, count) {
		return region.column >= 0 && region.row >= 0 && region.columnCount > 0 && region.rowCount > 0 && region.column + region.columnCount <= count && region.row + region.rowCount <= count;
	}
}

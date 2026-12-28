//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Matrix4 } from "../base/matrix4.js";
import { Vector3 } from "../base/vector3.js";
import { DrawItem3D } from "./drawqueue3d.js";
import { ATTRIBUTE_LOCATIONS_3D } from "./renderer3d.js";
import { SCREEN_OUTLINE_MAXIMUM_LINE_ID } from "./screenoutline.js";
import { attachConstantAttributes, createConstantAttributeBuffer, createDrawableMesh } from "./skinnedmodelmesh.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 꼭짓점 하나의 실수 수. (자리 3, 노멀 3)
const VERTEX_FLOAT_COUNT = 6;
// 조각 한 변의 기본 칸 수와 가장 큰 칸 수. (129 x 129 점까지 16 비트 번호에 든다)
const DEFAULT_PATCH_SIZE = 64;
const MAXIMUM_PATCH_SIZE = 128;
// 화면에서 허락하는 높이 어긋남의 기본 값. (화소, 유니티 Terrain.heightmapPixelError 의 기본값)
const DEFAULT_PIXEL_ERROR = 5;
// 이웃이 한 단계 거친 가장자리의 비트.
const EDGE_LEFT = 1; // -x
const EDGE_RIGHT = 2; // +x
const EDGE_TOP = 4; // -z
const EDGE_BOTTOM = 8; // +z
const EDGE_COMBINATION_COUNT = 16;
// 단계 색 보기의 색. (고운 단계부터)
const LEVEL_COLORS = System.Object.freeze([[1, 0.3, 0.3, 1], [1, 0.7, 0.2, 1], [0.9, 1, 0.3, 1], [0.3, 1, 0.4, 1], [0.3, 0.9, 1, 1], [0.4, 0.5, 1, 1], [0.8, 0.4, 1, 1], [1, 1, 1, 1]]);


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 조각의 번호 짓기. (단계마다 이웃 조합 열여섯, 모든 조각이 이 번호 하나를 나눠 쓴다)
// - 단계 L 은 점을 2^L 칸마다 하나씩 쓴다. 이웃이 한 단계 거친 가장자리에서는 이웃에 없는 홀수째 점을 바로 앞의 짝수째 점으로 붙인다.
//   그러면 가장자리에 남는 점이 이웃의 점과 꼭 같아서 틈이 없다. 넓이가 없어진 삼각형은 뺀다.
// - 칸마다 (열, 행) 과 (열 + 1, 행 + 1) 을 잇는 대각선으로 나눈다. (TerrainData 와 같은 면)
//==============================================================================
/**
 * @param { number } patchSize 조각 한 변의 칸 수. (2 의 거듭제곱)
 * @returns { { indices: Uint16Array, starts: number[], counts: number[], levelCount: number } } 번호와 범위. (범위는 단계 x 16 + 이웃 조합)
 * @private
 */
export function createTerrainIndices(patchSize) {
	const levelCount = System.Math.log2(patchSize) + 1;
	const pointCount = patchSize + 1;
	const indexList = [];
	const starts = [];
	const counts = [];
	for (let level = 0; level < levelCount; ++level) {
		const step = 1 << level;
		const cellCount = patchSize / step;
		for (let edgeMask = 0; edgeMask < EDGE_COMBINATION_COUNT; ++edgeMask) {
			const start = indexList.length;
			const readPoint = (column, row) => {
				let pointColumn = column;
				let pointRow = row;
				if ((column === 0 && (edgeMask & EDGE_LEFT) !== 0) || (column === cellCount && (edgeMask & EDGE_RIGHT) !== 0)) {
					pointRow -= row & 1;
				}
				if ((row === 0 && (edgeMask & EDGE_TOP) !== 0) || (row === cellCount && (edgeMask & EDGE_BOTTOM) !== 0)) {
					pointColumn -= column & 1;
				}
				return pointRow * step * pointCount + pointColumn * step;
			};
			const addTriangle = (first, second, third) => {
				if (first !== second && second !== third && third !== first) {
					indexList.push(first, second, third);
				}
			};
			for (let row = 0; row < cellCount; ++row) {
				for (let column = 0; column < cellCount; ++column) {
					const first = readPoint(column, row);
					const last = readPoint(column + 1, row + 1);
					addTriangle(first, readPoint(column, row + 1), last);
					addTriangle(first, last, readPoint(column + 1, row));
				}
			}
			starts.push(start);
			counts.push(indexList.length - start);
		}
	}
	return { indices: System.Uint16Array.from(indexList), starts: starts, counts: counts, levelCount: levelCount };
}

//==============================================================================
// 구멍이 있는 조각의 번호 짓기. (가장 고운 단계의 칸에서 뚫린 것을 뺀 것)
//==============================================================================
/**
 * @param { number } patchSize 조각 한 변의 칸 수.
 * @param { Uint8Array } holes 조각의 칸마다 하나. (줄 차례, 뚫렸으면 1)
 * @returns { Uint16Array } 번호. (모두 뚫렸으면 비어 있다)
 * @private
 */
export function createTerrainHoleIndices(patchSize, holes) {
	const pointCount = patchSize + 1;
	const indexList = [];
	for (let row = 0; row < patchSize; ++row) {
		for (let column = 0; column < patchSize; ++column) {
			if (holes[row * patchSize + column] === 0) {
				const first = row * pointCount + column;
				const last = first + pointCount + 1;
				indexList.push(first, first + pointCount, last, first, last, first + 1);
			}
		}
	}
	return System.Uint16Array.from(indexList);
}

//==============================================================================
// 조각의 높이 범위와 단계마다의 어긋남 재기. (가장 고운 면과의 높이 차 가운데 가장 큰 것, 거친 단계일수록 작아지지 않게)
//==============================================================================
/**
 * @param { TerrainData } terrainData 지형 자료.
 * @param { number } firstColumn 조각의 첫 점.
 * @param { number } firstRow 조각의 첫 점.
 * @param { number } patchSize 조각 한 변의 칸 수.
 * @param { number } levelCount 단계 수.
 * @param { Float64Array } errors 쓸 곳. (단계마다 하나)
 * @param { number } offset 쓸 자리.
 * @returns { { minimumHeight: number, maximumHeight: number } } 높이 범위.
 * @private
 */
export function writeTerrainPatchErrors(terrainData, firstColumn, firstRow, patchSize, levelCount, errors, offset) {
	const resolution = terrainData.getResolution();
	const heights = terrainData.getHeights();
	const origin = firstRow * resolution + firstColumn;
	let minimumHeight = System.Infinity;
	let maximumHeight = -System.Infinity;
	for (let row = 0; row <= patchSize; ++row) {
		for (let column = 0; column <= patchSize; ++column) {
			const height = heights[origin + row * resolution + column];
			minimumHeight = System.Math.min(minimumHeight, height);
			maximumHeight = System.Math.max(maximumHeight, height);
		}
	}
	errors[offset] = 0;
	for (let level = 1; level < levelCount; ++level) {
		const step = 1 << level;
		let error = errors[offset + level - 1];
		for (let row = 0; row <= patchSize; ++row) {
			const cellRow = System.Math.min(row - row % step, patchSize - step);
			const offsetZ = (row - cellRow) / step;
			for (let column = 0; column <= patchSize; ++column) {
				const cellColumn = System.Math.min(column - column % step, patchSize - step);
				const offsetX = (column - cellColumn) / step;
				const cell = origin + cellRow * resolution + cellColumn;
				const first = heights[cell];
				const last = heights[cell + step * resolution + step];
				let height = 0;
				if (offsetZ >= offsetX) {
					const corner = heights[cell + step * resolution];
					height = first + (last - corner) * offsetX + (corner - first) * offsetZ;
				}
				else {
					const corner = heights[cell + step];
					height = first + (corner - first) * offsetX + (last - corner) * offsetZ;
				}
				error = System.Math.max(error, System.Math.abs(heights[origin + row * resolution + column] - height));
			}
		}
		errors[offset + level] = error;
	}
	return { minimumHeight: minimumHeight, maximumHeight: maximumHeight };
}

//==============================================================================
// 이웃끼리 단계 차를 1 까지로 낮추기. (고운 쪽에 맞춘다, 앞과 뒤로 한 번씩 훑는다)
//==============================================================================
/**
 * @param { Uint8Array } levels 조각마다의 단계. (그 자리에서 고친다)
 * @param { number } patchCount 한 변의 조각 수.
 * @private
 */
export function limitTerrainLevels(levels, patchCount) {
	for (let index = 0; index < levels.length; ++index) {
		if (index % patchCount > 0) {
			levels[index] = System.Math.min(levels[index], levels[index - 1] + 1);
		}
		if (index >= patchCount) {
			levels[index] = System.Math.min(levels[index], levels[index - patchCount] + 1);
		}
	}
	for (let index = levels.length - 1; index >= 0; --index) {
		if (index % patchCount < patchCount - 1) {
			levels[index] = System.Math.min(levels[index], levels[index + 1] + 1);
		}
		if (index + patchCount < levels.length) {
			levels[index] = System.Math.min(levels[index], levels[index + patchCount] + 1);
		}
	}
}

//==============================================================================
// 이웃이 거친 가장자리의 비트 모으기.
//==============================================================================
/**
 * @param { Uint8Array } levels 조각마다의 단계.
 * @param { number } patchCount 한 변의 조각 수.
 * @param { number } column 조각의 자리.
 * @param { number } row 조각의 자리.
 * @returns { number } 가장자리 비트. (1 -x, 2 +x, 4 -z, 8 +z)
 * @private
 */
export function readTerrainEdgeMask(levels, patchCount, column, row) {
	const index = row * patchCount + column;
	const level = levels[index];
	let edgeMask = 0;
	if (column > 0 && levels[index - 1] > level) {
		edgeMask |= EDGE_LEFT;
	}
	if (column < patchCount - 1 && levels[index + 1] > level) {
		edgeMask |= EDGE_RIGHT;
	}
	if (row > 0 && levels[index - patchCount] > level) {
		edgeMask |= EDGE_TOP;
	}
	if (row < patchCount - 1 && levels[index + patchCount] > level) {
		edgeMask |= EDGE_BOTTOM;
	}
	return edgeMask;
}

//==============================================================================
// 자리와 상자 사이의 거리. (안이면 0)
//==============================================================================
/**
 * @param { number } value 자리.
 * @param { number } minimum 상자의 끝.
 * @param { number } maximum 상자의 끝.
 * @returns { number } 축 하나의 거리.
 */
function readAxisDistance(value, minimum, maximum) {
	return System.Math.max(minimum - value, value - maximum, 0);
}

//==============================================================================
// 텍스처 올리기의 상태 맞추기. (유닛 0 에서, 뒤집기와 곱하기를 끄고 한 뒤 돌려 놓는다, 레이어 묶음도 쓴다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext GL 컨텍스트.
 * @param { (webGL2RenderingContext: WebGL2RenderingContext) => void } upload 올리는 일.
 * @private
 */
export function uploadTerrainTexture(webGL2RenderingContext, upload) {
	const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
	const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
	const alignment = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_ALIGNMENT);
	webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
	webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
	webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_ALIGNMENT, 4);
	webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
	try {
		upload(webGL2RenderingContext);
	}
	finally {
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_ALIGNMENT, alignment);
	}
}


//==============================================================================
// 3D 지형. (TerrainData 를 조각으로 나눠 그린다, 유니티 Terrain 과 언리얼 Landscape 자리)
// - 격자를 조각(기본 64 x 64 칸)으로 나누고 조각마다 꼭짓점 버퍼 하나를 둔다. 번호는 단계와 이웃 조합마다 하나씩 지어 모든 조각이 나눠 쓴다.
// - 단계(LOD): 단계 L 은 점을 2^L 칸마다 쓴다. 조각마다 그 단계로 그리면 생기는 가장 큰 높이 차를 재 두고, 그것이 화면에서 setPixelError 의 화소(기본 5)를 넘지 않는 가장 거친 단계를 고른다.
//   거리는 카메라에서 조각의 상자까지다. 이웃한 조각의 단계 차는 1 까지이고, 고운 쪽의 가장자리를 거친 쪽의 점에 맞춰 이어 틈이 없다. 엔진 전역 LOD 배율(Engine.setLodBias)도 곱한다.
// - 그리기: addToDrawQueue 가 조각마다 그리기 항목(DrawItem3D)을 담는다. 그 뒤는 다른 메시와 같다. (조각마다의 절두체 컬링, 해와 점광의 그림자, 안개, 모서리 어둠, 반사 프로브, 바깥선)
//   그림자도 같은 프레임에 고른 단계로 그리니 addToDrawQueue 에는 주 카메라를 준다.
// - 재질: setMaterial 에 TerrainMaterial(PBR)이나 TerrainToonMaterial(툰)을 준다. 무게 그림과 노멀 그림은 지형이 쥐고 재질이 읽는다. 다른 재질도 되지만 텍스처 좌표는 없다.
//   노멀 그림은 가장 고운 단계의 노멀이라 단계가 바뀌어도 음영이 튀지 않는다.
// - 편집: TerrainData 의 편집 함수가 돌려준 네모를 updateHeights 나 updateWeights 에 넘기면 닿는 조각의 닿는 줄만 다시 올린다.
// - 구멍: 뚫린 칸의 삼각형을 번호에서 뺀다. 구멍이 있는 조각만 제 번호를 따로 쥐고, 구멍의 모양이 멀어져도 그대로이게 그 조각과 맞닿은 네 조각은 늘 가장 고운 단계로 그린다.
//   번호에 없으니 그림자, 깊이, 바깥선에서도 뚫려 있다. 고친 구멍은 updateHoles 에 넘긴다.
// - 자리: 지형은 옮길 수만 있고 돌리거나 늘리지 않는다. (유니티 Terrain 과 같다) setPosition 은 격자의 첫 점(모서리)이 놓일 월드 자리다.
// - TerrainData 는 쥐지 않는다. 읽는 함수와 고치는 함수에 지은 때와 같은 자료를 준다. (격자의 점 수와 크기가 같아야 한다)
//==============================================================================
/**
 * @example <caption>언덕을 해와 그림자 아래 그리기</caption>
 * import { Terrain3D, TerrainData, ToonRenderer, DrawQueue3D, Camera3D, Vector3 } from "./vanilla.js";
 * const canvas = document.createElement("canvas");
 * const renderer = new ToonRenderer(canvas.getContext("webgl2"));
 * const terrainData = TerrainData.create({ resolution: 129, width: 128, depth: 128 });
 * terrainData.raiseHeights({ x: 64, z: 64, radius: 40, strength: 15 });
 * const terrain = new Terrain3D(renderer, terrainData);
 * terrain.setPosition(-64, 0, -64);
 * const camera = new Camera3D();
 * camera.setPerspective(Math.PI / 3, 0.1, 500);
 * camera.lookAt(Vector3.create(0, 40, 80), Vector3.create(0, 0, 0), Vector3.up());
 * const drawQueue = new DrawQueue3D();
 * drawQueue.clear();
 * terrain.addToDrawQueue(drawQueue, camera, canvas.height);
 * drawQueue.draw(renderer, camera);
 * // Upload only the rectangle that changed.
 * terrain.updateHeights(terrainData, terrainData.raiseHeights({ x: 30, z: 30, radius: 8, strength: 2 }));
 * terrain.destroy();
 */
export class Terrain3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object } */ #renderer;
	/** @private @type { number } */ #resolution;
	/** @private @type { number } */ #width;
	/** @private @type { number } */ #depth;
	/** @private @type { number } */ #layerCount;
	/** @private @type { number } */ #weightResolution;
	/** @private @type { number } */ #patchSize;
	/** @private @type { number } */ #patchCount; // 한 변의 조각 수.
	/** @private @type { number } */ #levelCount;
	/** @private @type { number } */ #pixelError;
	/** @private @type { object | null } */ #material;
	/** @private @type { Vector3 } */ #position;
	/** @private @type { number[] } */ #indexStarts;
	/** @private @type { number[] } */ #indexCounts;
	/** @private @type { number } */ #indexCount;
	/** @private @type { WebGLBuffer } */ #indexBuffer;
	/** @private @type { WebGLBuffer } */ #constantAttributeBuffer;
	/** @private @type { Array<object> } */ #patchList; // 조각마다 { mesh, item, vertexBuffer, column, row, minimumHeight, maximumHeight, level, edgeMask, holeIndexBuffer (구멍이 있는 조각의 제 번호, 없으면 null), isFinest (늘 가장 고운 단계로 그릴지) }.
	/** @private @type { Float64Array } */ #errors; // 조각마다 단계마다의 어긋남.
	/** @private @type { Uint8Array } */ #levels;
	/** @private @type { Float32Array } */ #vertexData; // 조각 하나를 지을 때 다시 쓰는 칸.
	/** @private @type { WebGLTexture } */ #weightTexture;
	/** @private @type { WebGLTexture } */ #normalTexture;
	/** @private @type { number } */ #normalStep; // 노멀 그림의 화소 하나가 드는 점 수. (격자가 텍스처 한도보다 크면 2 이상)
	/** @private @type { boolean } */ #isNormalMipmapped;
	/** @private @type { boolean } */ #isLevelColored;
	/** @private @type { number } */ #sharedLineId; // 조각이 나눠 쓰는 선 번호. (0 이면 아직 담지 않은 것)
	/** @private @type { boolean } */ #isLineIdGiven; // setDrawOption 으로 선 번호를 받았는지.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } renderer ToonRenderer.
	 * @param { TerrainData } terrainData 지형 자료.
	 * @param { object } [options] 지형 값. ({ material = null, patchSize = 64 (조각 한 변의 칸 수, 8 ~ 128 의 2 의 거듭제곱, 격자보다 크면 격자 크기), pixelError = 5 (화소) })
	 */
	constructor(renderer, terrainData, options = {}) {
		super();

		this.#renderer = renderer;
		this.#resolution = terrainData.getResolution();
		this.#width = terrainData.getWidth();
		this.#depth = terrainData.getDepth();
		this.#layerCount = terrainData.getLayerCount();
		this.#weightResolution = terrainData.getWeightResolution();
		const cellCount = this.#resolution - 1;
		const requestedSize = options.patchSize !== undefined && options.patchSize >= 1 ? options.patchSize : DEFAULT_PATCH_SIZE;
		this.#patchSize = System.Math.min(2 ** System.Math.floor(System.Math.log2(requestedSize)), MAXIMUM_PATCH_SIZE, cellCount);
		this.#patchCount = cellCount / this.#patchSize;
		this.#pixelError = DEFAULT_PIXEL_ERROR;
		this.#material = null;
		this.#position = Vector3.create(0, 0, 0);
		this.#isLevelColored = false;
		this.#sharedLineId = 0;
		this.#isLineIdGiven = false;
		this.createPatches(terrainData);
		this.#weightTexture = null;
		this.updateWeights(terrainData);
		this.createNormalTexture(terrainData);
		if (options.pixelError !== undefined) {
			this.setPixelError(options.pixelError);
		}
		if (options.material !== undefined) {
			this.setMaterial(options.material);
		}
	}

	//==============================================================================
	// 조각과 번호 짓기.
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @private
	 */
	createPatches(terrainData) {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const indexRanges = createTerrainIndices(this.#patchSize);
		this.#indexStarts = indexRanges.starts;
		this.#indexCounts = indexRanges.counts;
		this.#indexCount = indexRanges.indices.length;
		this.#levelCount = indexRanges.levelCount;
		webGL2RenderingContext.bindVertexArray(null);
		this.#indexBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, this.#indexBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, indexRanges.indices, webGL2RenderingContext.STATIC_DRAW);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, null);
		this.#constantAttributeBuffer = createConstantAttributeBuffer(webGL2RenderingContext);
		const pointCount = this.#patchSize + 1;
		this.#vertexData = new System.Float32Array(pointCount * pointCount * VERTEX_FLOAT_COUNT);
		this.#errors = new System.Float64Array(this.#patchCount * this.#patchCount * this.#levelCount);
		this.#levels = new System.Uint8Array(this.#patchCount * this.#patchCount);
		this.#patchList = [];
		for (let row = 0; row < this.#patchCount; ++row) {
			for (let column = 0; column < this.#patchCount; ++column) {
				this.#patchList.push(this.createPatch(terrainData, column, row));
			}
		}
		if (terrainData.hasHoles()) {
			this.updateHoles(terrainData);
		}
	}

	//==============================================================================
	// 조각 하나 짓기.
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @param { number } column 조각의 자리.
	 * @param { number } row 조각의 자리.
	 * @returns { object } 조각.
	 * @private
	 */
	createPatch(terrainData, column, row) {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		this.writePatchVertices(terrainData, column, row, 0, this.#patchSize);
		const vertexBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, this.#vertexData, webGL2RenderingContext.STATIC_DRAW);
		const mesh = this.createPatchMesh(vertexBuffer, this.#indexBuffer, this.#indexCount);
		const options = { indexStart: this.#indexStarts[0], indexCount: this.#indexCounts[0] };
		const patch = { mesh: mesh, vertexBuffer: vertexBuffer, item: new DrawItem3D(mesh, Matrix4.createIdentity(), options), column: column, row: row, minimumHeight: 0, maximumHeight: 0, level: 0, edgeMask: 0, holeIndexBuffer: null, isFinest: false };
		this.updatePatchBounds(terrainData, patch);
		return patch;
	}

	//==============================================================================
	// 조각의 꼭짓점과 번호를 이은 모형 짓기.
	//==============================================================================
	/**
	 * @param { WebGLBuffer } vertexBuffer 조각의 꼭짓점.
	 * @param { WebGLBuffer } indexBuffer 번호. (나눠 쓰는 것이나 구멍이 있는 조각의 것)
	 * @param { number } indexCount 번호의 수.
	 * @returns { object } 모형.
	 * @private
	 */
	createPatchMesh(vertexBuffer, indexBuffer, indexCount) {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const vertexArray = webGL2RenderingContext.createVertexArray();
		webGL2RenderingContext.bindVertexArray(vertexArray);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBuffer);
		for (const [name, floatOffset] of [["vertexPosition", 0], ["vertexNormal", 3]]) {
			const location = ATTRIBUTE_LOCATIONS_3D[name];
			webGL2RenderingContext.enableVertexAttribArray(location);
			webGL2RenderingContext.vertexAttribPointer(location, 3, webGL2RenderingContext.FLOAT, false, VERTEX_FLOAT_COUNT * 4, floatOffset * 4);
		}
		attachConstantAttributes(webGL2RenderingContext, this.#constantAttributeBuffer);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, indexBuffer);
		webGL2RenderingContext.bindVertexArray(null);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, null);

		const pointCount = this.#patchSize + 1;
		const drawable = {
			vertexArray: vertexArray,
			isIndexed: true,
			indexBuffer: indexBuffer,
			indexCount: indexCount, // 모든 단계의 번호. (그릴 범위는 항목의 indexStart 와 indexCount)
			indexComponentType: webGL2RenderingContext.UNSIGNED_SHORT,
			vertexCount: pointCount * pointCount,
			outlineVertexArray: null,
			outlineIndexCount: 0,
			meshDescription: {},
			morphWeights: new System.Float32Array(0),
		};
		const mesh = createDrawableMesh(drawable, this.#constantAttributeBuffer, 0, null);
		mesh.isSkinned = false;
		return mesh;
	}

	//==============================================================================
	// 조각의 꼭짓점을 줄 범위만큼 다시 쓰는 칸에 쓰기. (자리는 지형 기준이라 모든 조각이 같은 모형 행렬을 쓴다)
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @param { number } patchColumn 조각의 자리.
	 * @param { number } patchRow 조각의 자리.
	 * @param { number } firstRow 조각 안의 첫 줄.
	 * @param { number } lastRow 조각 안의 끝 줄.
	 * @private
	 */
	writePatchVertices(terrainData, patchColumn, patchRow, firstRow, lastRow) {
		const vertexData = this.#vertexData;
		const heights = terrainData.getHeights();
		const cellWidth = terrainData.getCellWidth();
		const cellDepth = terrainData.getCellDepth();
		const pointCount = this.#patchSize + 1;
		for (let row = firstRow; row <= lastRow; ++row) {
			const gridRow = patchRow * this.#patchSize + row;
			for (let column = 0; column < pointCount; ++column) {
				const gridColumn = patchColumn * this.#patchSize + column;
				const offset = (row * pointCount + column) * VERTEX_FLOAT_COUNT;
				vertexData[offset] = gridColumn * cellWidth;
				vertexData[offset + 1] = heights[gridRow * this.#resolution + gridColumn];
				vertexData[offset + 2] = gridRow * cellDepth;
				terrainData.writeVertexNormal(gridColumn, gridRow, vertexData, offset + 3);
			}
		}
	}

	//==============================================================================
	// 조각의 높이 범위, 경계 구, 단계마다의 어긋남 다시 재기.
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @param { object } patch 조각.
	 * @private
	 */
	updatePatchBounds(terrainData, patch) {
		const patchSize = this.#patchSize;
		const range = writeTerrainPatchErrors(terrainData, patch.column * patchSize, patch.row * patchSize, patchSize, this.#levelCount, this.#errors, (patch.row * this.#patchCount + patch.column) * this.#levelCount);
		patch.minimumHeight = range.minimumHeight;
		patch.maximumHeight = range.maximumHeight;
		const halfWidth = patchSize * terrainData.getCellWidth() * 0.5;
		const halfDepth = patchSize * terrainData.getCellDepth() * 0.5;
		const halfHeight = (range.maximumHeight - range.minimumHeight) * 0.5;
		const center = patch.mesh.boundingCenter;
		center[0] = (patch.column * 2 + 1) * halfWidth;
		center[1] = (range.minimumHeight + range.maximumHeight) * 0.5;
		center[2] = (patch.row * 2 + 1) * halfDepth;
		patch.mesh.boundingRadius = System.Math.sqrt(halfWidth * halfWidth + halfHeight * halfHeight + halfDepth * halfDepth);
	}

	//==============================================================================
	// 바뀐 높이 올리기. (네모에 닿는 조각의 닿는 줄만, 노멀이 이웃 점을 보니 한 점 넓게 본다)
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지은 때와 같은 지형 자료.
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } [region] 바뀐 네모. (편집 함수가 돌려준 것, null 이면 하지 않는다, 주지 않으면 전체)
	 * @returns { number } 다시 올린 조각 수.
	 */
	updateHeights(terrainData, region = undefined) {
		if (region === null || terrainData.getResolution() !== this.#resolution) {
			return 0;
		}
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const lastPoint = this.#resolution - 1;
		const firstColumn = region !== undefined ? System.Math.max(region.column - 1, 0) : 0;
		const firstRow = region !== undefined ? System.Math.max(region.row - 1, 0) : 0;
		const lastColumn = region !== undefined ? System.Math.min(region.column + region.columnCount, lastPoint) : lastPoint;
		const lastRow = region !== undefined ? System.Math.min(region.row + region.rowCount, lastPoint) : lastPoint;
		const patchSize = this.#patchSize;
		const rowFloatCount = (patchSize + 1) * VERTEX_FLOAT_COUNT;
		let updatedCount = 0;
		for (const patch of this.#patchList) {
			const patchColumn = patch.column * patchSize;
			const patchRow = patch.row * patchSize;
			if (lastColumn < patchColumn || firstColumn > patchColumn + patchSize || lastRow < patchRow || firstRow > patchRow + patchSize) {
				continue;
			}
			const patchFirstRow = System.Math.max(firstRow - patchRow, 0);
			const patchLastRow = System.Math.min(lastRow - patchRow, patchSize);
			this.writePatchVertices(terrainData, patch.column, patch.row, patchFirstRow, patchLastRow);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, patch.vertexBuffer);
			webGL2RenderingContext.bufferSubData(webGL2RenderingContext.ARRAY_BUFFER, patchFirstRow * rowFloatCount * 4, this.#vertexData, patchFirstRow * rowFloatCount, (patchLastRow - patchFirstRow + 1) * rowFloatCount);
			this.updatePatchBounds(terrainData, patch);
			patch.item.markDirty();
			updatedCount += 1;
		}
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, null);
		this.uploadNormals(terrainData, firstColumn, firstRow, lastColumn, lastRow);
		return updatedCount;
	}

	//==============================================================================
	// 바뀐 구멍 올리기. (네모에 닿는 조각의 번호를 다시 짓는다)
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지은 때와 같은 지형 자료.
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } [region] 바뀐 칸의 네모. (paintHoles, setHole, writeHoles 가 돌려준 것, null 이면 하지 않는다, 주지 않으면 전체)
	 * @returns { number } 번호를 다시 지은 조각 수.
	 * @example <caption>지하로 들어가는 구멍 뚫기</caption>
	 * import { Terrain3D, TerrainData, ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * const terrain = new Terrain3D(renderer, terrainData);
	 * const triangleCount = terrain.getTriangleCount();
	 * terrain.updateHoles(terrainData, terrainData.paintHoles({ x: 32, z: 32, radius: 3 }));
	 * console.log(terrain.getTriangleCount() < triangleCount);
	 */
	updateHoles(terrainData, region = undefined) {
		if (region === null || terrainData.getResolution() !== this.#resolution) {
			return 0;
		}
		const patchSize = this.#patchSize;
		let updatedCount = 0;
		for (const patch of this.#patchList) {
			const cells = { column: patch.column * patchSize, row: patch.row * patchSize, columnCount: patchSize, rowCount: patchSize };
			if (region !== undefined && (region.column + region.columnCount <= cells.column || region.column >= cells.column + patchSize || region.row + region.rowCount <= cells.row || region.row >= cells.row + patchSize)) {
				continue;
			}
			const holes = terrainData.hasHoles() ? terrainData.readHoles(cells) : null;
			const hasHole = holes !== null && holes.includes(1);
			if (hasHole || patch.holeIndexBuffer !== null) {
				this.updatePatchHoles(patch, hasHole ? holes : null);
				updatedCount += 1;
			}
		}
		const hasPatchHole = (column, row) => column >= 0 && column < this.#patchCount && row >= 0 && row < this.#patchCount && this.#patchList[row * this.#patchCount + column].holeIndexBuffer !== null;
		for (const patch of this.#patchList) {
			patch.isFinest = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]].some(([offsetColumn, offsetRow]) => hasPatchHole(patch.column + offsetColumn, patch.row + offsetRow));
		}
		return updatedCount;
	}

	//==============================================================================
	// 조각 하나의 구멍 올리기. (구멍이 있으면 제 번호로, 없어졌으면 나눠 쓰는 번호로)
	//==============================================================================
	/**
	 * @param { object } patch 조각.
	 * @param { Uint8Array | null } holes 조각의 칸마다 하나. (구멍이 없어졌으면 null)
	 * @private
	 */
	updatePatchHoles(patch, holes) {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const options = patch.item.getOptions();
		if ((holes !== null) !== (patch.holeIndexBuffer !== null)) {
			const previousMesh = patch.mesh;
			if (holes !== null) {
				patch.holeIndexBuffer = webGL2RenderingContext.createBuffer();
				patch.mesh = this.createPatchMesh(patch.vertexBuffer, patch.holeIndexBuffer, this.#patchSize * this.#patchSize * 6);
			}
			else {
				webGL2RenderingContext.deleteBuffer(patch.holeIndexBuffer);
				patch.holeIndexBuffer = null;
				patch.mesh = this.createPatchMesh(patch.vertexBuffer, this.#indexBuffer, this.#indexCount);
			}
			patch.mesh.boundingCenter = previousMesh.boundingCenter;
			patch.mesh.boundingRadius = previousMesh.boundingRadius;
			patch.item.setMesh(patch.mesh);
			webGL2RenderingContext.deleteVertexArray(previousMesh.bodyVertexArray);
		}
		// 맞닿은 조각도 가장 고운 단계라 이웃에 맞출 가장자리가 없다. (구멍이 없어지면 다음 selectLevels 가 다시 고른다)
		patch.level = 0;
		patch.edgeMask = 0;
		options.indexStart = this.#indexStarts[0];
		options.indexCount = this.#indexCounts[0];
		if (this.#isLevelColored) {
			options.tintColor = LEVEL_COLORS[0];
		}
		if (holes !== null) {
			const indices = createTerrainHoleIndices(this.#patchSize, holes);
			webGL2RenderingContext.bindVertexArray(null);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, patch.holeIndexBuffer);
			webGL2RenderingContext.bufferData(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, indices, webGL2RenderingContext.DYNAMIC_DRAW);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, null);
			options.indexStart = 0;
			options.indexCount = indices.length;
		}
		patch.item.markDirty();
	}

	//==============================================================================
	// 바뀐 레이어 무게 올리기.
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지은 때와 같은 지형 자료.
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } | null } [region] 무게 그림의 바뀐 네모. (paintLayer 가 돌려준 것, null 이면 하지 않는다, 주지 않으면 전체를 새로 짓는다. 레이어 수를 바꿨으면 주지 않는다)
	 */
	updateWeights(terrainData, region = undefined) {
		if (region === null) {
			return;
		}
		const weightResolution = terrainData.getWeightResolution();
		const sliceCount = terrainData.getWeightSliceCount();
		const isRecreated = region === undefined || this.#weightTexture === null || weightResolution !== this.#weightResolution || sliceCount !== System.Math.ceil(this.#layerCount / 4);
		this.#weightResolution = weightResolution;
		this.#layerCount = terrainData.getLayerCount();
		this.uploadTexture((webGL2RenderingContext) => {
			const target = webGL2RenderingContext.TEXTURE_2D_ARRAY;
			if (isRecreated) {
				webGL2RenderingContext.deleteTexture(this.#weightTexture);
				this.#weightTexture = webGL2RenderingContext.createTexture();
				webGL2RenderingContext.bindTexture(target, this.#weightTexture);
				webGL2RenderingContext.texImage3D(target, 0, webGL2RenderingContext.RGBA8, weightResolution, weightResolution, sliceCount, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, terrainData.getWeights());
				webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR_MIPMAP_LINEAR);
				webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
				webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
				webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
			}
			else {
				webGL2RenderingContext.bindTexture(target, this.#weightTexture);
				webGL2RenderingContext.texSubImage3D(target, 0, region.column, region.row, 0, region.columnCount, region.rowCount, sliceCount, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, terrainData.readWeights(region));
			}
			webGL2RenderingContext.generateMipmap(target);
			webGL2RenderingContext.bindTexture(target, null);
		});
	}

	//==============================================================================
	// 노멀 그림 짓기. (가장 고운 단계의 노멀 x, z, 점 하나가 화소 하나)
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @private
	 */
	createNormalTexture(terrainData) {
		this.uploadTexture((webGL2RenderingContext) => {
			const maximumSize = webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_TEXTURE_SIZE);
			this.#normalStep = 1;
			while ((this.#resolution - 1) / this.#normalStep + 1 > maximumSize) {
				this.#normalStep *= 2;
			}
			// 밉맵은 반정밀 실수 텍스처에 그릴 수 있는 기기에서만 지을 수 있다.
			this.#isNormalMipmapped = webGL2RenderingContext.getExtension("EXT_color_buffer_float") !== null || webGL2RenderingContext.getExtension("EXT_color_buffer_half_float") !== null;
			const size = (this.#resolution - 1) / this.#normalStep + 1;
			const target = webGL2RenderingContext.TEXTURE_2D;
			this.#normalTexture = webGL2RenderingContext.createTexture();
			webGL2RenderingContext.bindTexture(target, this.#normalTexture);
			webGL2RenderingContext.texImage2D(target, 0, webGL2RenderingContext.RG16F, size, size, 0, webGL2RenderingContext.RG, webGL2RenderingContext.FLOAT, null);
			webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MIN_FILTER, this.#isNormalMipmapped ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.LINEAR);
			webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
			webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.texParameteri(target, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.bindTexture(target, null);
		});
		this.uploadNormals(terrainData, 0, 0, this.#resolution - 1, this.#resolution - 1);
	}

	//==============================================================================
	// 노멀 그림의 네모 올리기.
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @param { number } firstColumn 첫 점.
	 * @param { number } firstRow 첫 점.
	 * @param { number } lastColumn 끝 점.
	 * @param { number } lastRow 끝 점.
	 * @private
	 */
	uploadNormals(terrainData, firstColumn, firstRow, lastColumn, lastRow) {
		const step = this.#normalStep;
		const column = System.Math.ceil(firstColumn / step);
		const row = System.Math.ceil(firstRow / step);
		const columnCount = System.Math.floor(lastColumn / step) - column + 1;
		const rowCount = System.Math.floor(lastRow / step) - row + 1;
		if (columnCount <= 0 || rowCount <= 0) {
			return;
		}
		const values = new System.Float32Array(columnCount * rowCount * 2);
		const normal = [0, 0, 0];
		for (let rowIndex = 0; rowIndex < rowCount; ++rowIndex) {
			for (let columnIndex = 0; columnIndex < columnCount; ++columnIndex) {
				terrainData.writeVertexNormal((column + columnIndex) * step, (row + rowIndex) * step, normal, 0);
				const offset = (rowIndex * columnCount + columnIndex) * 2;
				values[offset] = normal[0];
				values[offset + 1] = normal[2];
			}
		}
		this.uploadTexture((webGL2RenderingContext) => {
			const target = webGL2RenderingContext.TEXTURE_2D;
			webGL2RenderingContext.bindTexture(target, this.#normalTexture);
			webGL2RenderingContext.texSubImage2D(target, 0, column, row, columnCount, rowCount, webGL2RenderingContext.RG, webGL2RenderingContext.FLOAT, values);
			if (this.#isNormalMipmapped) {
				webGL2RenderingContext.generateMipmap(target);
			}
			webGL2RenderingContext.bindTexture(target, null);
		});
	}

	//==============================================================================
	// 텍스처 올리기의 상태 맞추기. (유닛 0 에서, 뒤집기와 곱하기를 끄고 한 뒤 돌려 놓는다)
	//==============================================================================
	/**
	 * @param { (webGL2RenderingContext: WebGL2RenderingContext) => void } upload 올리는 일.
	 * @private
	 */
	uploadTexture(upload) {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		uploadTerrainTexture(webGL2RenderingContext, upload);
	}

	//==============================================================================
	// 재질 반환.
	//==============================================================================
	/**
	 * @returns { object | null } 재질.
	 */
	getMaterial() {
		return this.#material;
	}

	//==============================================================================
	// 재질 바꾸기. (TerrainMaterial, TerrainToonMaterial, 그 밖의 메시 재질)
	//==============================================================================
	/**
	 * @param { object | null } material 재질. (null 이면 툰 기본 재질)
	 */
	setMaterial(material) {
		this.#material = material;
		this.setDrawOption("material", material !== null ? material : undefined);
		// 지형 재질은 몸을 그릴 때마다 이 지형의 무게와 노멀 그림을 건다. (그림자 깊이는 텍스처를 읽지 않는다)
		const isTerrainMaterial = material !== null && typeof material.bindTerrain === "function";
		this.setDrawOption("onBeforeDraw", isTerrainMaterial ? (shaderProgram, webGL2RenderingContext, programKind) => {
			if (programKind === "solid") {
				material.bindTerrain(this, webGL2RenderingContext, shaderProgram);
			}
		} : undefined);
	}

	//==============================================================================
	// 모든 조각의 그리기 꼴 칸 바꾸기. (DrawQueue3D.addMesh 의 꼴, castsShadow, receivesShadow, lineId, stencil 같은 것)
	// - indexStart 와 indexCount 는 지형이 단계마다 정하니 바꾸지 않는다.
	// - lineId 를 주지 않으면 모든 조각이 첫 조각의 담은 차례 번호를 같이 쓴다. (조각 사이에 화면 바깥선이 생기지 않게)
	//==============================================================================
	/**
	 * @param { string } name 칸 이름.
	 * @param { any } value 값. (undefined 면 칸을 지워 기본값으로)
	 * @example <caption>그림자를 드리우지 않는 지형</caption>
	 * import { Terrain3D, TerrainData, ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const terrain = new Terrain3D(renderer, TerrainData.create({ resolution: 33 }));
	 * terrain.setDrawOption("castsShadow", false);
	 */
	setDrawOption(name, value) {
		if (name === "indexStart" || name === "indexCount") {
			return;
		}
		if (name === "lineId") {
			this.#isLineIdGiven = value !== undefined;
			this.#sharedLineId = 0;
		}
		for (const patch of this.#patchList) {
			patch.item.setOption(name, value);
		}
	}

	//==============================================================================
	// 격자의 첫 점이 놓일 월드 자리 바꾸기.
	//==============================================================================
	/**
	 * @param { number } x 월드 x.
	 * @param { number } y 월드 y.
	 * @param { number } z 월드 z.
	 */
	setPosition(x, y, z) {
		this.#position = Vector3.create(x, y, z);
		const modelMatrix = Matrix4.createTranslation(x, y, z);
		for (const patch of this.#patchList) {
			patch.item.setModelMatrix(modelMatrix);
		}
	}

	//==============================================================================
	// 격자의 첫 점이 놓인 월드 자리 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 월드 자리. (담아 둔 벡터, 고치지 않는다)
	 */
	getPosition() {
		return this.#position;
	}

	//==============================================================================
	// 화면에서 허락하는 높이 어긋남 바꾸기. (작을수록 곱고 무겁다)
	//==============================================================================
	/**
	 * @param { number } pixelError 화소. (0 이상의 유한한 수, 0 이면 어긋남이 없는 단계만, 아니면 무시한다)
	 */
	setPixelError(pixelError) {
		if (!(pixelError >= 0) || pixelError === System.Infinity) {
			return;
		}
		this.#pixelError = pixelError;
	}

	//==============================================================================
	// 화면에서 허락하는 높이 어긋남 반환.
	//==============================================================================
	/**
	 * @returns { number } 화소. (기본 5)
	 */
	getPixelError() {
		return this.#pixelError;
	}

	//==============================================================================
	// 단계 색 보기. (고운 단계부터 빨강, 주황, 노랑, 초록, 하늘, 파랑, 보라, 흰색을 틴트로 곱한다, 단계가 알맞은지 볼 때)
	//==============================================================================
	/**
	 * @param { boolean } isLevelColored 켤지.
	 */
	setLevelColored(isLevelColored) {
		this.#isLevelColored = isLevelColored;
		for (const patch of this.#patchList) {
			patch.item.setOption("tintColor", isLevelColored ? LEVEL_COLORS[System.Math.min(patch.level, LEVEL_COLORS.length - 1)] : undefined);
		}
	}

	//==============================================================================
	// 한 변의 조각 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 조각 수.
	 */
	getPatchCount() {
		return this.#patchCount;
	}

	//==============================================================================
	// 조각 한 변의 칸 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 칸 수.
	 */
	getPatchSize() {
		return this.#patchSize;
	}

	//==============================================================================
	// 조각의 지금 단계 반환. (selectLevels 가 고른 것)
	//==============================================================================
	/**
	 * @param { number } column 조각의 x 쪽 번호.
	 * @param { number } row 조각의 z 쪽 번호.
	 * @returns { number } 단계. (0 이 가장 곱다, 밖이면 -1)
	 */
	getPatchLevel(column, row) {
		if (!(column >= 0 && column < this.#patchCount && row >= 0 && row < this.#patchCount)) {
			return -1;
		}
		return this.#patchList[row * this.#patchCount + column].level;
	}

	//==============================================================================
	// 지금 단계로 모든 조각을 그릴 때의 삼각형 수. (화면 밖의 조각도 센다)
	//==============================================================================
	/**
	 * @returns { number } 삼각형 수.
	 */
	getTriangleCount() {
		let indexCount = 0;
		for (const patch of this.#patchList) {
			indexCount += patch.item.getOptions().indexCount;
		}
		return indexCount / 3;
	}

	//==============================================================================
	// 레이어 무게 그림 반환. (레이어 넷이 한 장인 배열 텍스처, 재질이 읽는다)
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 배열 텍스처. (updateWeights 가 새로 지을 수 있으니 쥐지 않는다)
	 */
	getWeightTexture() {
		return this.#weightTexture;
	}

	//==============================================================================
	// 노멀 그림 반환. (가장 고운 단계의 노멀 x, z)
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 텍스처.
	 */
	getNormalTexture() {
		return this.#normalTexture;
	}

	//==============================================================================
	// 재질이 지형 좌표를 그림의 좌표로 바꿀 값 반환.
	//==============================================================================
	/**
	 * @returns { number[] } [1 / 가로, 1 / 세로, 노멀 그림의 배율, 노멀 그림의 옮김]. (노멀 그림은 점이 화소 가운데라 (비율 x 배율 + 옮김))
	 * @private
	 */
	readMapTransform() {
		const size = (this.#resolution - 1) / this.#normalStep + 1;
		return [1 / this.#width, 1 / this.#depth, (size - 1) / size, 0.5 / size];
	}

	//==============================================================================
	// 레이어 수 반환. (updateWeights 가 마지막으로 읽은 것)
	//==============================================================================
	/**
	 * @returns { number } 레이어 수.
	 */
	getLayerCount() {
		return this.#layerCount;
	}

	//==============================================================================
	// 조각마다의 단계 고르기. (addToDrawQueue 가 부른다, 담지 않고 단계만 볼 때 따로 부른다)
	//==============================================================================
	/**
	 * @param { object } camera 주 카메라. (Camera3D)
	 * @param { number } viewportHeight 그리는 화면의 세로 화소 수.
	 */
	selectLevels(camera, viewportHeight) {
		const engine = System.vanillaEngine;
		const lodBias = engine !== undefined && engine !== null ? engine.getLodBias() : 1;
		const projectionScale = System.Math.abs(camera.getProjectionMatrix().getElements()[5]) * viewportHeight * 0.5 * lodBias;
		const isOrthographic = camera.isOrthographic();
		const eyePosition = camera.getEyePosition();
		const eyeX = eyePosition.x - this.#position.x;
		const eyeY = eyePosition.y - this.#position.y;
		const eyeZ = eyePosition.z - this.#position.z;
		const patchWidth = this.#width / this.#patchCount;
		const patchDepth = this.#depth / this.#patchCount;
		const patchList = this.#patchList;
		for (let index = 0; index < patchList.length; ++index) {
			const patch = patchList[index];
			const distanceX = readAxisDistance(eyeX, patch.column * patchWidth, (patch.column + 1) * patchWidth);
			const distanceY = readAxisDistance(eyeY, patch.minimumHeight, patch.maximumHeight);
			const distanceZ = readAxisDistance(eyeZ, patch.row * patchDepth, (patch.row + 1) * patchDepth);
			const distance = isOrthographic ? 1 : System.Math.sqrt(distanceX * distanceX + distanceY * distanceY + distanceZ * distanceZ);
			let level = patch.isFinest ? 0 : this.#levelCount - 1;
			while (level > 0 && this.#errors[index * this.#levelCount + level] * projectionScale > this.#pixelError * distance) {
				level -= 1;
			}
			this.#levels[index] = level;
		}
		limitTerrainLevels(this.#levels, this.#patchCount);
		for (let index = 0; index < patchList.length; ++index) {
			const patch = patchList[index];
			const level = this.#levels[index];
			const edgeMask = readTerrainEdgeMask(this.#levels, this.#patchCount, patch.column, patch.row);
			if (patch.level === level && patch.edgeMask === edgeMask) {
				continue;
			}
			patch.level = level;
			patch.edgeMask = edgeMask;
			const options = patch.item.getOptions();
			options.indexStart = this.#indexStarts[level * EDGE_COMBINATION_COUNT + edgeMask];
			options.indexCount = this.#indexCounts[level * EDGE_COMBINATION_COUNT + edgeMask];
			if (this.#isLevelColored) {
				options.tintColor = LEVEL_COLORS[System.Math.min(level, LEVEL_COLORS.length - 1)];
			}
			patch.item.markDirty();
		}
	}

	//==============================================================================
	// 그리기 줄에 담기. (단계를 고르고 조각마다 그리기 항목 하나, 화면 밖의 조각은 그리기 줄이 거른다)
	//==============================================================================
	/**
	 * @param { DrawQueue3D } drawQueue 그리기 줄. (clear 뒤)
	 * @param { object } camera 주 카메라. (Camera3D)
	 * @param { number } viewportHeight 그리는 화면의 세로 화소 수.
	 */
	addToDrawQueue(drawQueue, camera, viewportHeight) {
		this.selectLevels(camera, viewportHeight);
		const lineId = drawQueue.getItemCount() % SCREEN_OUTLINE_MAXIMUM_LINE_ID + 1;
		if (!this.#isLineIdGiven && this.#sharedLineId !== lineId) {
			this.#sharedLineId = lineId;
			for (const patch of this.#patchList) {
				patch.item.setOption("lineId", lineId);
			}
		}
		for (const patch of this.#patchList) {
			// 모두 뚫린 조각은 그릴 것이 없다.
			if (patch.item.getOptions().indexCount > 0) {
				drawQueue.addItem(patch.item);
			}
		}
	}

	//==============================================================================
	// 지형 좌표의 경계 상자 반환. (첫 점이 원점, updateHeights 가 올린 높이까지)
	//==============================================================================
	/**
	 * @returns { { minimum: Array<number>, maximum: Array<number> } } 상자. (월드의 상자는 getPosition 을 더한다)
	 * @example <caption>언덕의 높이</caption>
	 * import { Terrain3D, TerrainData, ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	 * terrainData.raiseHeights({ x: 16, z: 16, radius: 8, strength: 3 });
	 * console.log(new Terrain3D(renderer, terrainData).getBounds().maximum);
	 */
	getBounds() {
		let minimumHeight = System.Infinity;
		let maximumHeight = -System.Infinity;
		for (const patch of this.#patchList) {
			minimumHeight = System.Math.min(minimumHeight, patch.minimumHeight);
			maximumHeight = System.Math.max(maximumHeight, patch.maximumHeight);
		}
		return { minimum: [0, minimumHeight, 0], maximum: [this.#width, maximumHeight, this.#depth] };
	}

	//==============================================================================
	// 월드 자리의 땅 높이 읽기.
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @param { number } x 월드 x.
	 * @param { number } z 월드 z.
	 * @returns { number } 월드 y. (지형 밖이면 가장 가까운 가장자리)
	 */
	readWorldHeight(terrainData, x, z) {
		return terrainData.readHeight(x - this.#position.x, z - this.#position.z) + this.#position.y;
	}

	//==============================================================================
	// 월드의 광선으로 맞히기. (TerrainData.raycast 를 월드 자리로)
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @param { Vector3 } origin 월드 시작 자리.
	 * @param { Vector3 } direction 방향. (길이는 상관없다)
	 * @param { number } [maximumDistance] 볼 거리. (미터, 기본 끝없이)
	 * @returns { { distance: number, position: Vector3, normal: Vector3 } | null } 맞은 거리와 월드 자리와 노멀. (맞지 않으면 null)
	 * @example <caption>옮긴 지형을 내려다보기</caption>
	 * import { Terrain3D, TerrainData, ToonRenderer, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	 * const terrain = new Terrain3D(renderer, terrainData);
	 * terrain.setPosition(-16, 2, -16);
	 * const hit = terrain.raycast(terrainData, Vector3.create(0, 10, 0), Vector3.create(0, -1, 0));
	 * console.log(hit.distance, hit.position.y);
	 */
	raycast(terrainData, origin, direction, maximumDistance = System.Infinity) {
		const position = this.#position;
		const hit = terrainData.raycast(Vector3.create(origin.x - position.x, origin.y - position.y, origin.z - position.z), direction, maximumDistance);
		if (hit !== null) {
			hit.position = Vector3.create(hit.position.x + position.x, hit.position.y + position.y, hit.position.z + position.z);
		}
		return hit;
	}

	//==============================================================================
	// 파괴. (버퍼와 그림을 지운다, 재질은 남긴다)
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		for (const patch of this.#patchList) {
			webGL2RenderingContext.deleteVertexArray(patch.mesh.bodyVertexArray);
			webGL2RenderingContext.deleteBuffer(patch.vertexBuffer);
			webGL2RenderingContext.deleteBuffer(patch.holeIndexBuffer);
		}
		this.#patchList = [];
		webGL2RenderingContext.deleteBuffer(this.#indexBuffer);
		webGL2RenderingContext.deleteBuffer(this.#constantAttributeBuffer);
		webGL2RenderingContext.deleteTexture(this.#weightTexture);
		webGL2RenderingContext.deleteTexture(this.#normalTexture);
		this.#weightTexture = null;
		this.#normalTexture = null;
	}
}

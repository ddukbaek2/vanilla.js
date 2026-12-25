//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { runWithFileColors } from "../core/graphic/browsergraphiclimit.js";
import { ColorSpace } from "../core/graphic/colorspace.js";
import { markTwoChannelTexture } from "../core/graphic/compressedtexture.js";
import { applyBoundTextureQuality, readRequestedTextureAnisotropy, readTextureLevelCount, readTextureQuality } from "./texturequality.js";


//==============================================================================
// 상수 목록.
//==============================================================================
const TEXTURE_UPLOAD_UNIT = 4; // 텍스처를 지을 때 쓰는 유닛. (Renderer3D.createTexture 와 같다)
const DEFAULT_MEMORY_BUDGET = 512 * 1024 * 1024; // 예산의 기본값. (유니티 Mipmap Streaming 의 기본 512 MB 와 같다)
const DEFAULT_UPLOAD_BYTES_PER_FRAME = 4 * 1024 * 1024; // 프레임마다 올리는 바이트의 기본값. (createTextureAsync 의 한 프레임 몫과 같다)
const TAIL_SIZE = 64; // 늘 올려 두는 작은 단계의 긴 쪽 한도. (화소)
const SCREEN_HEIGHT_MARGIN = 2; // 화면 높이에 곱하는 넉넉함. (상자의 면은 경계 구보다 작고 구의 옆면은 접혀, 경계 구의 지름보다 텍스처가 촘촘하게 보인다)
const HEIGHT_HISTORY_COUNT = 8; // 화면 높이를 기억하는 프레임 수. (그 가운데 가장 큰 값을 쓴다)
const RESIDENT_LEVEL_BONUS = 0.25; // 예산을 나눌 때 이미 든 단계에 더 주는 몫. (비슷한 둘이 오가며 다시 올리지 않게)
const MAXIMUM_SCREEN_HEIGHT = 1000000; // 화면 높이의 위 끝. (카메라가 물체 안에 들었을 때)
const LINEAR_TABLE_SIZE = 16384; // 선형 값을 sRGB 로 되돌리는 표의 칸 수. (어두운 끝에서도 반 단계보다 촘촘하다)
const DRAW_BOUNDS_UNKNOWN = 0; // renderer3d.js 의 DRAW_BOUNDS_ 와 같은 값. (서로 불러오지 않게 여기 적는다)
const DRAW_BOUNDS_MODEL = 1;
const DRAW_BOUNDS_INSTANCE_DATA = 2;
const DRAW_BOUNDS_INSTANCE_BUFFER = 3;


let colorTable = null; // sRGB 와 선형을 오가는 표. (처음 쓸 때 짓는다)

//==============================================================================
// sRGB 와 선형을 오가는 표 반환. (처음 부를 때 짓는다)
//==============================================================================
/**
 * @returns { { linearTable: Float64Array, encodedTable: Uint8Array } } sRGB 바이트 -> 선형 값, 선형 값의 칸 -> sRGB 바이트.
 */
function readColorTable() {
	if (colorTable === null) {
		const linearTable = new System.Float64Array(256);
		for (let value = 0; value < 256; ++value) {
			const encoded = value / 255;
			linearTable[value] = encoded <= 0.04045 ? encoded / 12.92 : System.Math.pow((encoded + 0.055) / 1.055, 2.4);
		}
		const encodedTable = new System.Uint8Array(LINEAR_TABLE_SIZE);
		for (let index = 0; index < LINEAR_TABLE_SIZE; ++index) {
			const linear = index / (LINEAR_TABLE_SIZE - 1);
			const encoded = linear <= 0.0031308 ? linear * 12.92 : 1.055 * System.Math.pow(linear, 1 / 2.4) - 0.055;
			encodedTable[index] = System.Math.floor(encoded * 255 + 0.5);
		}
		colorTable = { linearTable: linearTable, encodedTable: encodedTable };
	}
	return colorTable;
}

//==============================================================================
// RGBA 픽셀의 밉 단계를 CPU 에서 짓기. (2 x 2 평균, 홀수 크기의 남는 줄은 버린다, 러스트 판과 바이트까지 같은 셈)
// - isLinearAveraged 면 색 셋을 선형으로 풀어 평균 낸다. (GPU 가 sRGB 형식의 밉맵을 지을 때처럼) 알파는 그대로 평균 낸다.
//==============================================================================
/**
 * @param { Uint8Array } pixels 0 단계의 RGBA. (그대로 쥔다)
 * @param { number } width 너비.
 * @param { number } height 높이.
 * @param { boolean } isLinearAveraged 색을 선형으로 풀어 평균 낼지.
 * @returns { Array<Uint8Array> } 단계마다의 RGBA. (0 단계부터 1 x 1 까지)
 */
export function buildMipmapLevels(pixels, width, height, isLinearAveraged) {
	const levelCount = readTextureLevelCount(width, height);
	const levelBytesList = [pixels];
	let sourceWidth = width;
	let sourceHeight = height;
	for (let level = 1; level < levelCount; ++level) {
		const source = levelBytesList[level - 1];
		const targetWidth = System.Math.max(1, sourceWidth >> 1);
		const targetHeight = System.Math.max(1, sourceHeight >> 1);
		const target = new System.Uint8Array(targetWidth * targetHeight * 4);
		const rightStep = sourceWidth > 1 ? 4 : 0;
		const bottomStep = sourceHeight > 1 ? sourceWidth * 4 : 0;
		for (let y = 0; y < targetHeight; ++y) {
			for (let x = 0; x < targetWidth; ++x) {
				const first = (y * 2 * sourceWidth + x * 2) * 4;
				const second = first + rightStep;
				const third = first + bottomStep;
				const fourth = third + rightStep;
				const offset = (y * targetWidth + x) * 4;
				for (let channel = 0; channel < 4; ++channel) {
					if (isLinearAveraged && channel < 3) {
						const { linearTable, encodedTable } = readColorTable();
						const average = (linearTable[source[first + channel]] + linearTable[source[second + channel]] + linearTable[source[third + channel]] + linearTable[source[fourth + channel]]) / 4;
						target[offset + channel] = encodedTable[System.Math.floor(average * (LINEAR_TABLE_SIZE - 1) + 0.5)];
					}
					else {
						target[offset + channel] = (source[first + channel] + source[second + channel] + source[third + channel] + source[fourth + channel] + 2) >> 2;
					}
				}
			}
		}
		levelBytesList.push(target);
		sourceWidth = targetWidth;
		sourceHeight = targetHeight;
	}
	return levelBytesList;
}

//==============================================================================
// 경계 구가 화면에서 차지하는 높이. (화소, 구에서 카메라에 가장 가까운 자리의 배율로 센다)
//==============================================================================
/**
 * @param { ArrayLike<number> } elements 보기와 투영 행렬의 수 16. (화면 전체를 -1 ~ 1 로)
 * @param { number } viewportHeight 화면 높이. (화소)
 * @param { ArrayLike<number> } sphere 가까운 자리를 찾을 구. ([x, y, z, 반지름])
 * @param { number } objectRadius 높이를 잴 물체의 반지름. (보통 구의 반지름, 인스턴스 묶음은 하나의 반지름)
 * @returns { number } 높이. (화소, 카메라가 구 안이면 아주 큰 값)
 */
export function readSphereScreenHeight(elements, viewportHeight, sphere, objectRadius) {
	const depthX = elements[3];
	const depthY = elements[7];
	const depthZ = elements[11];
	const depthSquare = depthX * depthX + depthY * depthY + depthZ * depthZ;
	let upX = elements[1];
	let upY = elements[5];
	let upZ = elements[9];
	if (depthSquare > 0) {
		// 렌즈를 옮기거나 화면 칸에 그리는 투영은 세로 줄에 깊이 몫이 섞인다. 그 몫은 배율이 아니다.
		const ratio = (upX * depthX + upY * depthY + upZ * depthZ) / depthSquare;
		upX -= depthX * ratio;
		upY -= depthY * ratio;
		upZ -= depthZ * ratio;
	}
	const centerDepth = depthX * sphere[0] + depthY * sphere[1] + depthZ * sphere[2] + elements[15];
	const nearestDepth = centerDepth - System.Math.sqrt(depthSquare) * sphere[3];
	const height = objectRadius * System.Math.sqrt(upX * upX + upY * upY + upZ * upZ) * viewportHeight;
	return nearestDepth * MAXIMUM_SCREEN_HEIGHT > height ? height / nearestDepth : MAXIMUM_SCREEN_HEIGHT;
}


//==============================================================================
// 텍스처 스트리밍. (밉 단계가 든 텍스처를 작은 단계부터 올려 바로 그리고, 화면에 크게 보이는 것부터 큰 단계를 프레임마다 나눠 올린다)
// - 유니티의 Mipmap Streaming, 언리얼의 Texture Streaming 과 같은 자리다. Renderer3D.getTextureStreaming 이 준다.
// - createTexture, createCompressedTexture, createTextureAsync 의 옵션 isStreamed 를 켠 텍스처에만 걸린다. (기본 꺼짐)
//   돌려받은 텍스처는 가장 작은 단계들(긴 쪽 64 이하)이 든 진짜 텍스처라 처음 프레임부터 그려진다. 큰 단계는 따로 짓고 툰 렌더러가 묶을 때 바꿔 묶는다. (재질과 그리기 꼴은 그대로 둔다)
//   그래서 게임이 제 셰이더로 직접 묶는 곳은 getCurrentTexture 로 지금 텍스처를 받아 묶는다.
// - 텍스처를 단계만큼만 다시 짓는다. TEXTURE_BASE_LEVEL 을 옮기는 길은 윈도우 브라우저(ANGLE D3D11)가 온 크기의 저장소를 잡아 메모리가 줄지 않는다.
// - 얼마나 크게 보이는지는 툰 렌더러가 그리기마다 경계 구의 화면 높이로 알린다. 다른 길로 그리면 reportScreenHeight 로 알린다. 그림자 패스는 세지 않는다.
//   바라는 단계는 긴 쪽 / (화면 높이 x 2) 의 로그를 내린 것이다. 최근 여덟 프레임 가운데 가장 크게 보인 것을 쓴다.
// - 예산(setMemoryBudget)은 다 올린 단계의 합에 건다. 모자라면 덜 보이는 것이 거친 단계를 쓰고, 이미 든 것은 자리가 필요할 때 놓는다. (setUnusedLevelDiscarded 를 켜면 바로 놓는다)
//   단계를 바꾸는 동안에는 짓는 텍스처 하나가 더 있다. (getPendingByteCount)
// - 품질 항목 textureMipmapLimit 이 n 이면 n 보다 고운 단계는 올리지 않는다. (보통 텍스처와 달리 메모리도 준다) 이방성은 보통 텍스처와 같다.
// - 올릴 바이트는 CPU 메모리에 쥔다. 압축 텍스처는 파일의 단계 그대로, 보통 그림은 지을 때 CPU 에서 밉 단계를 짓는다. (큰 그림은 로딩 동안 짓는다)
//==============================================================================
/**
 * @example <caption>바닥 텍스처를 스트리밍으로 짓고 예산을 정하기</caption>
 * import { ToonRenderer, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const textureStreaming = renderer.getTextureStreaming();
 * textureStreaming.setMemoryBudget(64 * 1024 * 1024);
 * const pixels = new Uint8Array(512 * 512 * 4).fill(200);
 * const texture = renderer.createTexture({ width: 512, height: 512, data: pixels }, { isStreamed: true });
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#ffffff");
 * const mesh = renderer.createMesh(builder.readArrays());
 * for (let frame = 0; frame < 3; ++frame) {
 * 	renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * 	renderer.drawMesh(mesh, Matrix4.createIdentity(), { baseColorTexture: texture });
 * 	renderer.endFrame();
 * }
 * if (textureStreaming.getResidentLevel(texture) >= textureStreaming.getLevelCount(texture) - 1) {
 * 	throw new Error("nothing was streamed");
 * }
 * renderer.deleteTexture(texture);
 */
export class TextureStreaming extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { Map<WebGLTexture, object> } */ #entryTable; // 돌려준 텍스처 -> 칸.
	/** @private @type { number } */ #memoryBudget;
	/** @private @type { number } */ #uploadBytesPerFrame;
	/** @private @type { boolean } */ #isUnusedLevelDiscarded;
	/** @private @type { number } */ #mipmapBias;
	/** @private @type { number } */ #updateNumber; // 프레임 차례.
	/** @private @type { number } */ #lastFrameUploadByteCount;
	/** @private @type { object | null } */ #job; // 짓는 중인 텍스처. ({ entry, level, texture, uploadLevel, uploadRow })
	/** @private @type { number } */ #appliedChangeSerial; // 마지막으로 건 품질 설정 바뀜 차례 번호.
	/** @private @type { number } */ #mipmapLimit; // 품질 항목 textureMipmapLimit.
	/** @private @type { Float64Array } */ #viewProjectionElements; // 이번 프레임의 보기와 투영.
	/** @private @type { number } */ #viewportHeight;
	/** @private @type { object } */ #draw; // 지금 그리는 것. (스트리밍 텍스처를 묶을 때만 화면 높이를 셈한다)

	//==============================================================================
	// 생성. (Renderer3D.getTextureStreaming 이 하나 짓는다, 직접 짓지 않는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext 텍스처를 지을 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super();
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#entryTable = new System.Map();
		this.#memoryBudget = DEFAULT_MEMORY_BUDGET;
		this.#uploadBytesPerFrame = DEFAULT_UPLOAD_BYTES_PER_FRAME;
		this.#isUnusedLevelDiscarded = false;
		this.#mipmapBias = 0;
		this.#updateNumber = 0;
		this.#lastFrameUploadByteCount = 0;
		this.#job = null;
		this.#appliedChangeSerial = -1;
		this.#mipmapLimit = 0;
		this.#viewProjectionElements = new System.Float64Array(16);
		this.#viewportHeight = 0;
		this.#draw = { isIgnored: true, screenHeight: -1, boundsKind: DRAW_BOUNDS_UNKNOWN, mesh: null, modelElements: null, instanceCount: 0, instanceBuffer: null, instanceData: null, instanceStride: 0, instanceShift: null, uvScale: 1 };
	}

	//==============================================================================
	// 예산 정하기. (기본 512 MiB)
	//==============================================================================
	/**
	 * @param { number } byteCount 스트리밍 텍스처가 쓸 GPU 메모리. (바이트, 가장 작은 단계는 예산보다 많아도 늘 둔다, 수가 아니거나 음수면 0)
	 */
	setMemoryBudget(byteCount) {
		this.#memoryBudget = byteCount > 0 ? byteCount : 0;
	}

	//==============================================================================
	// 예산 반환.
	//==============================================================================
	/**
	 * @returns { number } 예산. (바이트)
	 */
	getMemoryBudget() {
		return this.#memoryBudget;
	}

	//==============================================================================
	// 프레임마다 올릴 바이트 정하기. (기본 4 MiB, 한 줄도 못 올릴 만큼 작으면 한 줄은 올린다)
	//==============================================================================
	/**
	 * @param { number } byteCount beginFrame 한 번에 올릴 바이트. (0 이하나 Infinity 면 나누지 않는다)
	 */
	setUploadBytesPerFrame(byteCount) {
		this.#uploadBytesPerFrame = byteCount > 0 ? byteCount : System.Infinity;
	}

	//==============================================================================
	// 프레임마다 올릴 바이트 반환.
	//==============================================================================
	/**
	 * @returns { number } 바이트. (나누지 않으면 Infinity)
	 */
	getUploadBytesPerFrame() {
		return this.#uploadBytesPerFrame;
	}

	//==============================================================================
	// 안 쓰는 단계를 예산이 남아도 놓을지 정하기. (기본 false, 자리가 필요할 때만 놓는다)
	// - 켜면 멀어진 텍스처의 큰 단계를 바로 놓아 메모리가 늘 화면만큼만 들고, 다시 다가오면 다시 올린다. (유니티의 streamingTextureDiscardUnusedMips)
	//==============================================================================
	/**
	 * @param { boolean } isUnusedLevelDiscarded 바로 놓을지. (true 일 때만 켠다)
	 */
	setUnusedLevelDiscarded(isUnusedLevelDiscarded) {
		this.#isUnusedLevelDiscarded = isUnusedLevelDiscarded === true;
	}

	//==============================================================================
	// 안 쓰는 단계를 예산이 남아도 놓는지.
	//==============================================================================
	/**
	 * @returns { boolean } 바로 놓으면 참.
	 */
	isUnusedLevelDiscarded() {
		return this.#isUnusedLevelDiscarded;
	}

	//==============================================================================
	// 모든 텍스처의 바라는 단계에 더할 값 정하기. (기본 0, 1 이면 한 단계 거칠게, -1 이면 한 단계 곱게)
	//==============================================================================
	/**
	 * @param { number } mipmapBias 더할 단계 수. (유한한 수가 아니면 0)
	 */
	setMipmapBias(mipmapBias) {
		this.#mipmapBias = System.Number.isFinite(mipmapBias) ? mipmapBias : 0;
	}

	//==============================================================================
	// 모든 텍스처의 바라는 단계에 더하는 값 반환.
	//==============================================================================
	/**
	 * @returns { number } 단계 수.
	 */
	getMipmapBias() {
		return this.#mipmapBias;
	}

	//==============================================================================
	// 텍스처의 우선 순위 정하기. (기본 0, 예산을 나누고 올리는 차례에만 걸리고 바라는 단계는 그대로다)
	// - 단계 수로 적는다. 1 이면 두 배 크게 보이는 것처럼 앞선다.
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture isStreamed 로 지은 텍스처. (아니면 아무것도 하지 않는다)
	 * @param { number } priority 우선 순위. (유한한 수가 아니면 0)
	 */
	setTexturePriority(texture, priority) {
		const entry = this.#entryTable.get(texture);
		if (entry !== undefined) {
			entry.priority = System.Number.isFinite(priority) ? priority : 0;
		}
	}

	//==============================================================================
	// 텍스처의 우선 순위 반환.
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture 텍스처.
	 * @returns { number } 우선 순위. (스트리밍 텍스처가 아니면 0)
	 */
	getTexturePriority(texture) {
		return this.#entryTable.get(texture)?.priority ?? 0;
	}

	//==============================================================================
	// 텍스처의 바라는 단계를 못 박기. (컷신이 시작하기 전에 미리 올릴 때처럼 화면 크기로 어림할 수 없을 때)
	// - 예산과 품질의 해상도 한계는 그대로 걸린다. 놓고 싶지 않으면 우선 순위도 올린다.
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture isStreamed 로 지은 텍스처. (아니면 아무것도 하지 않는다)
	 * @param { number | null } level 단계. (0 이 가장 크다, null 이면 화면 크기로 되돌린다)
	 */
	setRequestedLevel(texture, level) {
		const entry = this.#entryTable.get(texture);
		if (entry !== undefined) {
			entry.requestedLevel = typeof level === "number" && System.Number.isFinite(level) ? System.Math.max(0, System.Math.floor(level)) : null;
		}
	}

	//==============================================================================
	// 못 박은 단계 반환.
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture 텍스처.
	 * @returns { number | null } 단계. (못 박지 않았거나 스트리밍 텍스처가 아니면 null)
	 */
	getRequestedLevel(texture) {
		return this.#entryTable.get(texture)?.requestedLevel ?? null;
	}

	//==============================================================================
	// 이번 프레임에 이 텍스처를 쓰는 물체의 화면 높이 알리기. (툰 렌더러를 거치지 않고 그리는 곳, 툰 렌더러는 스스로 알린다)
	// - 같은 프레임에 여러 번 부르면 가장 큰 값을 쓴다. 보이는 동안 프레임마다 부른다.
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture isStreamed 로 지은 텍스처. (아니면 아무것도 하지 않는다)
	 * @param { number } screenHeight 텍스처가 한 번 덮는 물체의 화면 높이. (화소)
	 */
	reportScreenHeight(texture, screenHeight) {
		const entry = this.#entryTable.get(texture);
		if (entry !== undefined && screenHeight > entry.reportedHeight) {
			entry.reportedHeight = System.Math.min(screenHeight, MAXIMUM_SCREEN_HEIGHT);
		}
	}

	//==============================================================================
	// 스트리밍 텍스처인지.
	//==============================================================================
	/**
	 * @param { WebGLTexture | null | undefined } texture 텍스처.
	 * @returns { boolean } isStreamed 로 지어 스트리밍되면 참. (작아서 보통 텍스처로 지은 것은 거짓)
	 */
	isStreamedTexture(texture) {
		return this.#entryTable.has(texture);
	}

	//==============================================================================
	// 지금 든 단계까지의 텍스처 반환. (제 셰이더로 직접 묶을 때, 단계가 바뀌면 객체도 바뀌므로 프레임마다 다시 받는다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } texture 텍스처.
	 * @returns { WebGLTexture | null } 지금 텍스처. (스트리밍 텍스처가 아니면 받은 것 그대로)
	 */
	getCurrentTexture(texture) {
		return this.#entryTable.get(texture)?.currentTexture ?? texture;
	}

	//==============================================================================
	// 지금 든 가장 큰 단계 반환.
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture 텍스처.
	 * @returns { number } 단계. (0 이 가장 크다, 스트리밍 텍스처가 아니면 -1)
	 */
	getResidentLevel(texture) {
		return this.#entryTable.get(texture)?.residentLevel ?? -1;
	}

	//==============================================================================
	// 바라는 단계 반환. (예산을 보기 전, 마지막 beginFrame 에서 셈한 것)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture 텍스처.
	 * @returns { number } 단계. (스트리밍 텍스처가 아니면 -1)
	 */
	getDesiredLevel(texture) {
		return this.#entryTable.get(texture)?.desiredLevel ?? -1;
	}

	//==============================================================================
	// 단계 수 반환.
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture 텍스처.
	 * @returns { number } 단계 수. (스트리밍 텍스처가 아니면 0)
	 */
	getLevelCount(texture) {
		return this.#entryTable.get(texture)?.source.levelBytesList.length ?? 0;
	}

	//==============================================================================
	// 스트리밍 텍스처 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 텍스처 수.
	 */
	getTextureCount() {
		return this.#entryTable.size;
	}

	//==============================================================================
	// 다 올린 단계의 GPU 메모리 반환. (예산과 견주는 값)
	//==============================================================================
	/**
	 * @returns { number } 바이트. (늘 두는 가장 작은 단계까지)
	 */
	getResidentByteCount() {
		let sum = 0;
		for (const entry of this.#entryTable.values()) {
			sum += readEntryByteCount(entry, entry.residentLevel);
		}
		return sum;
	}

	//==============================================================================
	// 짓는 중인 텍스처의 GPU 메모리 반환. (다 올리면 옛 것과 바꾸고 옛 것을 지운다)
	//==============================================================================
	/**
	 * @returns { number } 바이트. (짓는 것이 없으면 0)
	 */
	getPendingByteCount() {
		return this.#job !== null ? this.#job.entry.chainByteCountList[this.#job.level] : 0;
	}

	//==============================================================================
	// 마지막 프레임에 올린 바이트 반환. (텍스처를 지을 때 올린 가장 작은 단계는 세지 않는다)
	//==============================================================================
	/**
	 * @returns { number } 바이트.
	 */
	getLastFrameUploadByteCount() {
		return this.#lastFrameUploadByteCount;
	}

	//==============================================================================
	// 보통 그림을 스트리밍으로 짓기. (Renderer3D.createTexture 가 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } source createTexture 의 그림.
	 * @param { object } options createTexture 의 옵션.
	 * @param { string } colorSpace 렌더러의 색 공간.
	 * @returns { WebGLTexture | null } 텍스처. (작아서 나눌 것이 없으면 null)
	 */
	createTexture(source, options, colorSpace) {
		if (System.Math.max(source.width, source.height) <= TAIL_SIZE) {
			return null;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const isLinearColor = colorSpace === ColorSpace.linear && options.isColorData !== false;
		const levelBytesList = buildMipmapLevels(this.readSourcePixels(source), source.width, source.height, isLinearColor);
		const streamSource = { width: source.width, height: source.height, levelBytesList: levelBytesList, internalFormat: isLinearColor ? webGL2RenderingContext.SRGB8_ALPHA8 : webGL2RenderingContext.RGBA8, blockWidth: 1, blockHeight: 1, blockByteCount: 4, sizeStep: 1, isCompressed: false, isTwoChannel: false };
		return this.createEntry(streamSource, options);
	}

	//==============================================================================
	// 압축 텍스처를 스트리밍으로 짓기. (Renderer3D.createCompressedTexture 가 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { CompressedTexture } compressedTexture 읽은 압축 텍스처.
	 * @param { object } options createTexture 의 옵션.
	 * @param { string } colorSpace 렌더러의 색 공간.
	 * @returns { WebGLTexture | null } 텍스처. (단계가 하나거나 작아서 나눌 것이 없으면 null)
	 */
	createCompressedTexture(compressedTexture, options, colorSpace) {
		// 누르지 않은 실수 꼴은 단계를 압축 부르기로 나눠 올리지 못한다. (한 번에 올린다)
		if (compressedTexture.isUncompressed()) {
			return null;
		}
		const width = compressedTexture.getWidth();
		const height = compressedTexture.getHeight();
		const levelCount = compressedTexture.getLevelCount();
		if (levelCount < 2 || System.Math.max(width, height) <= TAIL_SIZE) {
			return null;
		}
		const uploadFormat = compressedTexture.readUploadFormat(this.#webGL2RenderingContext, colorSpace === ColorSpace.linear && options.isColorData !== false);
		const levelBytesList = [];
		for (let level = 0; level < levelCount; ++level) {
			levelBytesList.push(compressedTexture.getLevelBytes(level));
		}
		return this.createEntry({ width: width, height: height, levelBytesList: levelBytesList, isCompressed: true, ...uploadFormat }, options);
	}

	//==============================================================================
	// 칸을 짓고 가장 작은 단계들을 올리기.
	//==============================================================================
	/**
	 * @private
	 * @param { object } source 올릴 바이트와 꼴.
	 * @param { object } options createTexture 의 옵션.
	 * @returns { WebGLTexture | null } 텍스처. (나눌 단계가 없으면 null)
	 */
	createEntry(source, options) {
		const levelCount = source.levelBytesList.length;
		const chainByteCountList = new System.Array(levelCount).fill(0);
		for (let level = levelCount - 1; level >= 0; --level) {
			chainByteCountList[level] = source.levelBytesList[level].length + (level + 1 < levelCount ? chainByteCountList[level + 1] : 0);
		}
		// 텍스처의 맨 위가 될 수 있는 단계. (BC 는 맨 위의 너비와 높이가 4 의 배수여야 한다)
		const topLevelList = [];
		for (let level = 0; level < levelCount; ++level) {
			if (System.Math.max(1, source.width >> level) % source.sizeStep !== 0 || System.Math.max(1, source.height >> level) % source.sizeStep !== 0) {
				continue;
			}
			topLevelList.push(level);
			if (System.Math.max(source.width >> level, source.height >> level) <= TAIL_SIZE) {
				break;
			}
		}
		const tailLevel = topLevelList[topLevelList.length - 1];
		if (tailLevel === 0) {
			return null;
		}
		const isFiltered = options.isFiltered !== false;
		const entry = {
			texture: null, currentTexture: null, source: source, chainByteCountList: chainByteCountList, topLevelList: topLevelList, tailLevel: tailLevel, residentLevel: tailLevel, desiredLevel: tailLevel, targetLevel: tailLevel, rawLevel: tailLevel,
			isFiltered: isFiltered, isRepeated: options.isRepeated !== false, requestedAnisotropy: readRequestedTextureAnisotropy(isFiltered, options.anisotropy),
			priority: 0, requestedLevel: null, reportedHeight: 0, heightList: new System.Float64Array(HEIGHT_HISTORY_COUNT),
		};
		const job = { entry: entry, level: tailLevel, texture: null, uploadLevel: tailLevel, uploadRow: 0 };
		this.runUpload(() => {
			job.texture = this.createStorage(entry, tailLevel);
			this.uploadRows(job, System.Infinity);
		});
		entry.texture = job.texture;
		entry.currentTexture = job.texture;
		if (source.isTwoChannel) {
			markTwoChannelTexture(job.texture);
		}
		this.#entryTable.set(entry.texture, entry);
		return entry.texture;
	}

	//==============================================================================
	// 스트리밍 텍스처 지우기. (Renderer3D.deleteTexture 가 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLTexture } texture 텍스처.
	 * @returns { boolean } 스트리밍 텍스처라 지웠으면 참.
	 */
	deleteTexture(texture) {
		const entry = this.#entryTable.get(texture);
		if (entry === undefined) {
			return false;
		}
		if (this.#job !== null && this.#job.entry === entry) {
			this.cancelJob();
		}
		if (entry.currentTexture !== entry.texture) {
			this.#webGL2RenderingContext.deleteTexture(entry.currentTexture);
		}
		this.#webGL2RenderingContext.deleteTexture(entry.texture);
		this.#entryTable.delete(texture);
		return true;
	}

	//==============================================================================
	// 모두 지우기. (렌더러를 지울 때)
	//==============================================================================
	destroy() {
		for (const texture of [...this.#entryTable.keys()]) {
			this.deleteTexture(texture);
		}
		super.destroy();
	}

	//==============================================================================
	// 프레임 하나 나아가기. (Renderer3D.beginFrame 의 첫머리, 지난 프레임에 알린 화면 높이로 단계를 정하고 정한 바이트까지 올린다)
	//==============================================================================
	/**
	 * @private
	 */
	update() {
		this.#lastFrameUploadByteCount = 0;
		if (this.#entryTable.size === 0) {
			return;
		}
		this.applyQuality();
		const historyIndex = this.#updateNumber % HEIGHT_HISTORY_COUNT;
		this.#updateNumber += 1;
		for (const entry of this.#entryTable.values()) {
			entry.heightList[historyIndex] = entry.reportedHeight;
			entry.reportedHeight = 0;
			this.updateDesiredLevel(entry);
		}
		this.updateTargetLevels();
		this.runUpload(() => {
			let remainingByteCount = this.#uploadBytesPerFrame;
			while (remainingByteCount > 0) {
				if (this.#job !== null && this.isJobStale(this.#job)) {
					this.cancelJob();
				}
				if (this.#job === null && !this.startJob(remainingByteCount)) {
					break;
				}
				// 이번 프레임에 아직 아무것도 올리지 않았으면 한 줄은 올린다. (한 줄이 한도보다 커도 나아가게)
				const byteCount = this.uploadRows(this.#job, remainingByteCount, this.#lastFrameUploadByteCount === 0);
				this.#lastFrameUploadByteCount += byteCount;
				remainingByteCount -= byteCount;
				if (this.#job.uploadLevel < this.#job.entry.source.levelBytesList.length) {
					break;
				}
				this.finishJob();
			}
		});
	}

	//==============================================================================
	// 이번 프레임의 보기 정하기. (Renderer3D.beginFrame 의 끝머리)
	//==============================================================================
	/**
	 * @private
	 * @param { ArrayLike<number> } viewProjectionElements 보기와 투영 행렬의 수 16.
	 * @param { number } viewportHeight 화면 높이. (화소)
	 */
	setFrameView(viewProjectionElements, viewportHeight) {
		this.#viewProjectionElements.set(viewProjectionElements);
		this.#viewportHeight = viewportHeight;
		this.#draw.isIgnored = true;
	}

	//==============================================================================
	// 지금 그리는 것 정하기. (툰 렌더러가 그리기마다 부른다, 화면 높이는 스트리밍 텍스처를 묶을 때 셈한다)
	//==============================================================================
	/**
	 * @private
	 * @param { boolean } isIgnored 화면 크기로 세지 않을 그리기인지. (그림자 패스)
	 * @param { number } boundsKind 경계의 갈래. (DRAW_BOUNDS_)
	 * @param { object } mesh 모형. (boundingCenter, boundingRadius)
	 * @param { ArrayLike<number> } modelElements 모형 행렬의 수 16.
	 * @param { number } instanceCount 인스턴스 수.
	 * @param { object | null } instanceBuffer 영구 인스턴스 버퍼. (bounds)
	 * @param { ArrayLike<number> } instanceData 인스턴스 올리기 칸.
	 * @param { number } instanceStride 인스턴스마다 수의 개수.
	 * @param { ArrayLike<number> | null } instanceShift 영구 인스턴스 버퍼의 월드 옮김.
	 * @param { ArrayLike<number> | undefined } uvTransform UV 옮김. ([u, v, u 배, v 배])
	 */
	setDraw(isIgnored, boundsKind, mesh, modelElements, instanceCount, instanceBuffer, instanceData, instanceStride, instanceShift, uvTransform) {
		const draw = this.#draw;
		draw.isIgnored = isIgnored;
		draw.screenHeight = -1;
		draw.boundsKind = boundsKind;
		draw.mesh = mesh;
		draw.modelElements = modelElements;
		draw.instanceCount = instanceCount;
		draw.instanceBuffer = instanceBuffer;
		draw.instanceData = instanceData;
		draw.instanceStride = instanceStride;
		draw.instanceShift = instanceShift;
		draw.uvScale = uvTransform !== undefined && uvTransform !== null ? System.Math.min(System.Math.abs(uvTransform[2]), System.Math.abs(uvTransform[3])) : 1;
	}

	//==============================================================================
	// 묶을 텍스처 반환. (스트리밍 텍스처면 지금 텍스처로 바꾸고, 지금 그리는 것의 화면 높이를 적는다)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLTexture } texture 그리기 꼴의 텍스처.
	 * @returns { WebGLTexture } 묶을 텍스처.
	 */
	resolveTexture(texture) {
		const entry = this.#entryTable.get(texture);
		if (entry === undefined) {
			return texture;
		}
		const draw = this.#draw;
		if (!draw.isIgnored) {
			if (draw.screenHeight < 0) {
				draw.screenHeight = this.readDrawScreenHeight();
			}
			if (draw.screenHeight > entry.reportedHeight) {
				entry.reportedHeight = draw.screenHeight;
			}
		}
		return entry.currentTexture;
	}

	//==============================================================================
	// 지금 그리는 것의 화면 높이. (인스턴스는 가장 크게 보이는 것, 경계를 모르면 화면 전체)
	//==============================================================================
	/**
	 * @private
	 * @returns { number } 텍스처가 한 번 덮는 화면 높이. (화소)
	 */
	readDrawScreenHeight() {
		const draw = this.#draw;
		const elements = this.#viewProjectionElements;
		const viewportHeight = this.#viewportHeight;
		const center = draw.mesh.boundingCenter;
		const radius = draw.mesh.boundingRadius;
		let screenHeight = 0;
		if (draw.boundsKind === DRAW_BOUNDS_MODEL) {
			const sphere = readTransformedSphere(draw.modelElements, 0, center, radius);
			screenHeight = readSphereScreenHeight(elements, viewportHeight, sphere, sphere[3]);
		}
		else if (draw.boundsKind === DRAW_BOUNDS_INSTANCE_DATA) {
			for (let index = 0; index < draw.instanceCount; ++index) {
				const sphere = readTransformedSphere(draw.instanceData, index * draw.instanceStride, center, radius);
				screenHeight = System.Math.max(screenHeight, readSphereScreenHeight(elements, viewportHeight, sphere, sphere[3]));
			}
		}
		else if (draw.boundsKind === DRAW_BOUNDS_INSTANCE_BUFFER && draw.instanceBuffer !== null && draw.instanceBuffer.bounds !== null) {
			// 묶음에서 카메라에 가장 가까운 자리에 하나가 있다고 본다.
			const bounds = draw.instanceBuffer.bounds;
			const shift = draw.instanceShift ?? [0, 0, 0];
			const reach = System.Math.sqrt(center[0] * center[0] + center[1] * center[1] + center[2] * center[2]) + radius;
			const sphere = [bounds.center[0] + shift[0], bounds.center[1] + shift[1], bounds.center[2] + shift[2], bounds.radius + bounds.scale * reach];
			screenHeight = readSphereScreenHeight(elements, viewportHeight, sphere, radius * bounds.scale);
		}
		else {
			screenHeight = viewportHeight;
		}
		return System.Math.min(draw.uvScale > 0 ? screenHeight / draw.uvScale : MAXIMUM_SCREEN_HEIGHT, MAXIMUM_SCREEN_HEIGHT);
	}

	//==============================================================================
	// 품질 항목 따르기. (바뀌었을 때만 해상도 한계와 이방성을 다시 건다)
	//==============================================================================
	/**
	 * @private
	 */
	applyQuality() {
		const textureQuality = readTextureQuality();
		if (textureQuality.changeSerial === this.#appliedChangeSerial) {
			return;
		}
		this.#appliedChangeSerial = textureQuality.changeSerial;
		this.#mipmapLimit = textureQuality.mipmapLimit;
		this.runUpload(() => {
			for (const entry of this.#entryTable.values()) {
				this.applyTextureQuality(entry, entry.texture, entry.tailLevel, true);
				if (entry.currentTexture !== entry.texture) {
					this.applyTextureQuality(entry, entry.currentTexture, entry.residentLevel, true);
				}
			}
			if (this.#job !== null) {
				this.applyTextureQuality(this.#job.entry, this.#job.texture, this.#job.level, true);
			}
		});
	}

	//==============================================================================
	// 텍스처 하나에 품질 걸기. (맨 위 단계만큼 덜어 낸 해상도 한계, 이방성)
	//==============================================================================
	/**
	 * @private
	 * @param { object } entry 칸.
	 * @param { WebGLTexture } texture 걸 텍스처.
	 * @param { number } topLevel 그 텍스처의 맨 위 단계.
	 * @param { boolean } isReapplied 다시 걸기인지.
	 */
	applyTextureQuality(entry, texture, topLevel, isReapplied) {
		const textureQuality = readTextureQuality();
		this.#webGL2RenderingContext.bindTexture(this.#webGL2RenderingContext.TEXTURE_2D, texture);
		applyBoundTextureQuality(this.#webGL2RenderingContext, entry.requestedAnisotropy, entry.source.levelBytesList.length - topLevel, textureQuality.anisotropyQuality, textureQuality.mipmapLimit - topLevel, isReapplied);
	}

	//==============================================================================
	// 바라는 단계 셈하기. (못 박은 단계나 최근 프레임의 가장 큰 화면 높이로)
	//==============================================================================
	/**
	 * @private
	 * @param { object } entry 칸.
	 */
	updateDesiredLevel(entry) {
		let screenHeight = 0;
		for (let index = 0; index < HEIGHT_HISTORY_COUNT; ++index) {
			screenHeight = System.Math.max(screenHeight, entry.heightList[index]);
		}
		if (entry.requestedLevel !== null) {
			entry.rawLevel = entry.requestedLevel;
		}
		else if (screenHeight > 0) {
			entry.rawLevel = System.Math.log2(System.Math.max(entry.source.width, entry.source.height) / (screenHeight * SCREEN_HEIGHT_MARGIN)) + this.#mipmapBias;
		}
		else {
			entry.rawLevel = entry.tailLevel;
		}
		entry.desiredLevel = this.readTopLevel(entry, System.Math.max(this.#mipmapLimit, System.Math.floor(entry.rawLevel)));
	}

	//==============================================================================
	// 맨 위가 될 수 있는 단계로 맞추기. (바라는 단계보다 거칠지 않은 것 가운데 가장 거친 것, 해상도 한계는 넘지 않는다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } entry 칸.
	 * @param { number } level 바라는 단계.
	 * @returns { number } 단계.
	 */
	readTopLevel(entry, level) {
		let topLevel = entry.tailLevel;
		for (let index = entry.topLevelList.length - 1; index >= 0; --index) {
			const candidateLevel = entry.topLevelList[index];
			if (topLevel <= level || candidateLevel < this.#mipmapLimit) {
				break;
			}
			topLevel = candidateLevel;
		}
		return topLevel;
	}

	//==============================================================================
	// 예산을 나눠 목표 단계 정하기. (가장 모자란 것부터 한 단계씩 준다)
	// - 모자람은 그 단계가 바라는 단계보다 거친 만큼에 우선 순위를 더한 것이다. 단계마다 하나씩 줄어들므로 한 번 늘어놓고 차례로 준다.
	//==============================================================================
	/**
	 * @private
	 */
	updateTargetLevels() {
		const stepList = [];
		let byteCount = 0;
		let order = 0;
		for (const entry of this.#entryTable.values()) {
			entry.targetLevel = entry.tailLevel;
			entry.isTargetBlocked = false;
			byteCount += entry.chainByteCountList[entry.tailLevel];
			for (let index = entry.topLevelList.length - 2; index >= 0 && entry.topLevelList[index] >= entry.desiredLevel; --index) {
				const level = entry.topLevelList[index];
				const bonus = level >= entry.residentLevel ? RESIDENT_LEVEL_BONUS : 0;
				stepList.push({ entry: entry, level: level, need: entry.topLevelList[index + 1] - entry.rawLevel + entry.priority + bonus, order: order });
				++order;
			}
		}
		stepList.sort((first, second) => second.need - first.need || first.order - second.order);
		for (const step of stepList) {
			const entry = step.entry;
			if (entry.isTargetBlocked) {
				continue;
			}
			const stepByteCount = readEntryByteCount(entry, step.level) - readEntryByteCount(entry, entry.targetLevel);
			if (byteCount + stepByteCount > this.#memoryBudget) {
				entry.isTargetBlocked = true;
				continue;
			}
			byteCount += stepByteCount;
			entry.targetLevel = step.level;
		}
	}

	//==============================================================================
	// 다음에 지을 것 고르기. (놓기만 하면 되는 것은 바로 놓는다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } remainingByteCount 이번 프레임에 더 올릴 수 있는 바이트.
	 * @returns { boolean } 지을 것을 정했으면 참.
	 */
	startJob(remainingByteCount) {
		while (true) {
			const residentByteCount = this.getResidentByteCount();
			let neediest = null;
			let neediestNeed = -System.Infinity;
			let idlest = null;
			let idlestNeed = System.Infinity;
			let isLimitExceeded = false;
			for (const entry of this.#entryTable.values()) {
				const need = entry.residentLevel - entry.rawLevel + entry.priority;
				if (entry.residentLevel > entry.targetLevel && need > neediestNeed) {
					neediest = entry;
					neediestNeed = need;
				}
				if (entry.residentLevel < entry.targetLevel) {
					// 품질의 해상도 한계보다 고운 것은 쓸 일이 없어 먼저 놓는다.
					const isOverLimit = entry.residentLevel < this.#mipmapLimit;
					const idleNeed = isOverLimit ? -System.Infinity : need;
					isLimitExceeded = isLimitExceeded || isOverLimit;
					if (idlest === null || idleNeed < idlestNeed) {
						idlest = entry;
						idlestNeed = idleNeed;
					}
				}
			}
			let entry = null;
			let level = 0;
			if (neediest !== null && residentByteCount <= this.#memoryBudget) {
				level = this.readNextLevel(neediest, remainingByteCount);
				const nextByteCount = residentByteCount - readEntryByteCount(neediest, neediest.residentLevel) + readEntryByteCount(neediest, level);
				entry = nextByteCount <= this.#memoryBudget ? neediest : null;
			}
			if (entry === null && idlest !== null && (neediest !== null || residentByteCount > this.#memoryBudget || this.#isUnusedLevelDiscarded || isLimitExceeded)) {
				entry = idlest;
				level = idlest.targetLevel;
			}
			if (entry === null) {
				return false;
			}
			if (level === entry.tailLevel) {
				// 가장 작은 단계는 늘 있으므로 지금 것을 지우기만 한다.
				this.#webGL2RenderingContext.deleteTexture(entry.currentTexture);
				entry.currentTexture = entry.texture;
				entry.residentLevel = level;
				continue;
			}
			this.#job = { entry: entry, level: level, texture: this.createStorage(entry, level), uploadLevel: level, uploadRow: 0 };
			return true;
		}
	}

	//==============================================================================
	// 이번에 갈 단계. (남은 바이트로 다 올릴 수 있는 가장 고운 단계, 없으면 지금보다 한 단계 고운 것)
	//==============================================================================
	/**
	 * @private
	 * @param { object } entry 칸.
	 * @param { number } remainingByteCount 이번 프레임에 더 올릴 수 있는 바이트.
	 * @returns { number } 단계.
	 */
	readNextLevel(entry, remainingByteCount) {
		let nextLevel = entry.targetLevel;
		for (const level of entry.topLevelList) {
			if (level < entry.targetLevel || level >= entry.residentLevel) {
				continue;
			}
			nextLevel = level;
			if (entry.chainByteCountList[level] <= remainingByteCount) {
				break;
			}
		}
		return nextLevel;
	}

	//==============================================================================
	// 짓던 것이 쓸모없어졌는지. (고운 쪽으로 가던 것이 목표보다 고와졌거나, 놓던 것이 다시 필요해졌을 때)
	//==============================================================================
	/**
	 * @private
	 * @param { object } job 짓는 것.
	 * @returns { boolean } 그만둘지.
	 */
	isJobStale(job) {
		const entry = job.entry;
		if (job.level < entry.residentLevel) {
			return job.level < entry.targetLevel;
		}
		return entry.targetLevel <= entry.residentLevel;
	}

	//==============================================================================
	// 짓던 것 버리기.
	//==============================================================================
	/**
	 * @private
	 */
	cancelJob() {
		this.#webGL2RenderingContext.deleteTexture(this.#job.texture);
		this.#job = null;
	}

	//==============================================================================
	// 다 지은 것으로 바꾸고 옛 것 지우기.
	//==============================================================================
	/**
	 * @private
	 */
	finishJob() {
		const job = this.#job;
		const entry = job.entry;
		if (entry.currentTexture !== entry.texture) {
			this.#webGL2RenderingContext.deleteTexture(entry.currentTexture);
		}
		entry.currentTexture = job.texture;
		entry.residentLevel = job.level;
		this.#job = null;
	}

	//==============================================================================
	// 그 단계부터 든 빈 텍스처 짓기. (거르기, 감싸기, 품질까지, 묶은 채 둔다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } entry 칸.
	 * @param { number } topLevel 맨 위 단계.
	 * @returns { WebGLTexture } 텍스처.
	 */
	createStorage(entry, topLevel) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const source = entry.source;
		const texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		webGL2RenderingContext.texStorage2D(webGL2RenderingContext.TEXTURE_2D, source.levelBytesList.length - topLevel, source.internalFormat, System.Math.max(1, source.width >> topLevel), System.Math.max(1, source.height >> topLevel));
		const wrap = entry.isRepeated ? webGL2RenderingContext.REPEAT : webGL2RenderingContext.CLAMP_TO_EDGE;
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, entry.isFiltered ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.NEAREST_MIPMAP_NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, entry.isFiltered ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, wrap);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, wrap);
		this.applyTextureQuality(entry, texture, topLevel, false);
		return texture;
	}

	//==============================================================================
	// 짓는 텍스처에 줄 띠를 이어 올리기. (한도까지, 단계가 끝나면 다음 단계로)
	//==============================================================================
	/**
	 * @private
	 * @param { object } job 짓는 것.
	 * @param { number } byteLimit 올릴 바이트의 한도.
	 * @param { boolean } [isProgressForced] 한도보다 커도 한 줄은 올릴지.
	 * @returns { number } 올린 바이트.
	 */
	uploadRows(job, byteLimit, isProgressForced = false) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const source = job.entry.source;
		let uploadedByteCount = 0;
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, job.texture);
		while (job.uploadLevel < source.levelBytesList.length) {
			const width = System.Math.max(1, source.width >> job.uploadLevel);
			const height = System.Math.max(1, source.height >> job.uploadLevel);
			const rowByteCount = System.Math.ceil(width / source.blockWidth) * source.blockByteCount;
			const rowCount = System.Math.ceil(height / source.blockHeight);
			let uploadRowCount = System.Math.min(rowCount - job.uploadRow, System.Math.floor((byteLimit - uploadedByteCount) / rowByteCount));
			if (uploadRowCount <= 0) {
				if (!isProgressForced || uploadedByteCount > 0) {
					break;
				}
				uploadRowCount = 1;
			}
			const top = job.uploadRow * source.blockHeight;
			const bandHeight = System.Math.min(uploadRowCount * source.blockHeight, height - top);
			const bytes = source.levelBytesList[job.uploadLevel].subarray(job.uploadRow * rowByteCount, (job.uploadRow + uploadRowCount) * rowByteCount);
			if (source.isCompressed) {
				webGL2RenderingContext.compressedTexSubImage2D(webGL2RenderingContext.TEXTURE_2D, job.uploadLevel - job.level, 0, top, width, bandHeight, source.internalFormat, bytes);
			}
			else {
				webGL2RenderingContext.texSubImage2D(webGL2RenderingContext.TEXTURE_2D, job.uploadLevel - job.level, 0, top, width, bandHeight, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, bytes);
			}
			uploadedByteCount += uploadRowCount * rowByteCount;
			job.uploadRow += uploadRowCount;
			if (job.uploadRow >= rowCount) {
				job.uploadRow = 0;
				job.uploadLevel += 1;
			}
		}
		return uploadedByteCount;
	}

	//==============================================================================
	// 올리는 동안의 GL 상태를 정하고 부른 뒤 되돌리기. (Renderer3D.createTexture 와 같다: 제 유닛에 묶고, 풀고, 유닛 0 을 고른 채 둔다)
	//==============================================================================
	/**
	 * @private
	 * @param { () => void } callback 올리는 함수.
	 */
	runUpload(callback) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
		const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + TEXTURE_UPLOAD_UNIT);
		try {
			callback();
		}
		finally {
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
			webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
			webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
		}
	}

	//==============================================================================
	// 그림의 RGBA 픽셀 읽기. (바이트면 베끼고, 그림이면 잠깐 올려 GPU 에서 되읽는다, 알파를 곱하지 않은 그대로)
	//==============================================================================
	/**
	 * @private
	 * @param { object } source createTexture 의 그림.
	 * @returns { Uint8Array } RGBA. (위 줄부터)
	 */
	readSourcePixels(source) {
		const width = source.width;
		const height = source.height;
		if (System.ArrayBuffer.isView(source.data)) {
			return new System.Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength).slice(0, width * height * 4);
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const pixels = new System.Uint8Array(width * height * 4);
		const previousDrawFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.DRAW_FRAMEBUFFER_BINDING);
		const previousReadFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.READ_FRAMEBUFFER_BINDING);
		this.runUpload(() => {
			const texture = webGL2RenderingContext.createTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
			runWithFileColors(webGL2RenderingContext, source, () => webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, source));
			const framebuffer = webGL2RenderingContext.createFramebuffer();
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
			webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, previousDrawFramebuffer);
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, previousReadFramebuffer);
			webGL2RenderingContext.deleteFramebuffer(framebuffer);
			webGL2RenderingContext.deleteTexture(texture);
		});
		return pixels;
	}
}

//==============================================================================
// 칸이 그 단계까지 들 때의 GPU 메모리. (늘 두는 가장 작은 단계의 텍스처까지)
//==============================================================================
/**
 * @param { object } entry 칸.
 * @param { number } level 맨 위 단계.
 * @returns { number } 바이트.
 */
function readEntryByteCount(entry, level) {
	const tailByteCount = entry.chainByteCountList[entry.tailLevel];
	return level === entry.tailLevel ? tailByteCount : tailByteCount + entry.chainByteCountList[level];
}

//==============================================================================
// 경계 구를 행렬로 옮기기. (반지름은 가장 큰 크기를 곱한다)
//==============================================================================
/**
 * @param { ArrayLike<number> } elements 행렬의 수가 든 배열.
 * @param { number } offset 행렬이 시작하는 자리.
 * @param { ArrayLike<number> } center 구의 가운데.
 * @param { number } radius 구의 반지름.
 * @returns { Array<number> } [x, y, z, 반지름].
 */
function readTransformedSphere(elements, offset, center, radius) {
	const readAxisLength = (axisOffset) => System.Math.sqrt(elements[axisOffset] * elements[axisOffset] + elements[axisOffset + 1] * elements[axisOffset + 1] + elements[axisOffset + 2] * elements[axisOffset + 2]);
	return [
		elements[offset] * center[0] + elements[offset + 4] * center[1] + elements[offset + 8] * center[2] + elements[offset + 12],
		elements[offset + 1] * center[0] + elements[offset + 5] * center[1] + elements[offset + 9] * center[2] + elements[offset + 13],
		elements[offset + 2] * center[0] + elements[offset + 6] * center[1] + elements[offset + 10] * center[2] + elements[offset + 14],
		radius * System.Math.max(readAxisLength(offset), readAxisLength(offset + 4), readAxisLength(offset + 8)),
	];
}

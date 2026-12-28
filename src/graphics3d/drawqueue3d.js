//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { ToonBlendMode } from "./toon/toonmaterial.js";
import { SCREEN_OUTLINE_MAXIMUM_LINE_ID, LINE_VARIANT_ALPHA_TEST, LINE_VARIANT_DISSOLVE, LINE_VARIANT_MATERIAL, LINE_VARIANT_MATERIAL_TARGET, LINE_VARIANT_MORPH, readLineSurfaceVariant } from "./screenoutline.js";
import { isMirroredMesh, ZERO_RENDER_ORIGIN, readRelativeView, applyEngineFrameTime } from "./renderer3d.js";
import { writeInstanceBufferSphere, isAmbientOcclusionColorUsed, isSameBatchState, DRAW_STATE_JOINT_MATRICES, DRAW_STATE_INDEX_START, DRAW_STATE_INDEX_COUNT, DRAW_STATE_IS_MIRRORED, DRAW_STATE_MATERIAL, DRAW_STATE_IS_TRANSPARENT, DRAW_STATE_HAS_OUTLINE, DRAW_STATE_IS_CULLED, DRAW_STATE_CASTS_CHARACTER_SHADOW, DRAW_STATE_CASTS_SHADOW, DRAW_STATE_LINE_ID, DRAW_STATE_GROUP, DRAW_STATE_IS_DEPTH_PREPASSED, DRAW_STATE_IS_DRAWN_AFTER_POST_PROCESS, DRAW_STATE_BASE_COLOR_TEXTURE, DRAW_STATE_IS_BODY_DRAWN, DRAW_STATE_LIGHT_SET, DRAW_STATE_MORPH_WEIGHTS, DRAW_STATE_ALPHA_CUTOFF, DRAW_STATE_LOD_FADE, DRAW_STATE_CULL_MODE, DRAW_STATE_DISSOLVE_MODE, DRAW_STATE_DISSOLVE_AMOUNT, DRAW_STATE_UV_MOTION, EMPTY_OPTIONS, readActiveMorphWeights, DRAW_STATE_DEPTH_COMPARE, DRAW_STATE_RENDER_QUEUE, DRAW_STATE_IS_FAKE_SHADOW, readFakeShadowVariant, DEPTH_VARIANT_DISSOLVE, EMPTY_DRAWABLE_OPTIONS_LIST, DRAW_STATE_IS_HAIR_SHADOW_CASTER, DRAW_STATE_RECEIVES_HAIR_SHADOW, HAIR_SHADOW_DRAW_CAST, HAIR_SHADOW_DRAW_COVER, HAIR_SHADOW_DRAW_MARK } from "./toon/toonrenderer.js";
import { readItemRenderQueue } from "./materialbase.js";
import { findDrawableOptions, writeSkinnedDrawOptions } from "./skinnedmodelmesh.js";
import { ShadowUpdateMode } from "./shadowmap.js";
import { readUvMotionMaskTexture, UV_MOTION_FLOAT_COUNT, writeUvMotionUniformValues } from "./toon/toonuvmotion.js";
import { DISSOLVE_SHAPE_FLOAT_COUNT, isDissolvableMaterial, readDissolveMaskTexture, writeDissolveShapeValues } from "./toon/toondissolve.js";
import { ShaderPass } from "./shader.js";
import { COMPARE_FUNCTION_LESS_EQUAL_INDEX, readCompareFunctionIndex } from "./stencilstate.js";
import { readDrawReflector } from "./screenreflection.js";
import { HAIR_SHADOW_STENCIL_BIT, readHairShadowSettings, readHairShadowShift } from "./hairshadow.js";
import { Matrix4 } from "../base/matrix4.js";
import { FrameProfiler } from "../core/graphic/frameprofiler.js";
import { WebGLStateCache } from "../core/graphic/webglstatecache.js";
import { FrontHairShadowPath, QualityItem, readEngineQualitySettings } from "../core/qualitysettings.js";


/**
 * @example <caption>그리기 줄로 그림자, 화면 공간 바깥선, 비치는 것까지 한 프레임</caption>
 * import { ToonRenderer, DrawQueue3D, ScreenOutline, MeshBuilder, createSphereGeometry, ShadowMap, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createIdentity(), "#f0e8e0", { hasOutline: false });
 * const ballMesh = renderer.createMesh(builder.readArrays());
 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.4, -1, -0.3), 5, 0.5, 30);
 * renderer.setShadow(shadowMap, 1);
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 2, 5), Vector3.create(0, 0.5, 0), Vector3.create(0, 1, 0));
 * const queue = new DrawQueue3D();
 * queue.setScreenOutline(new ScreenOutline(webGL2RenderingContext));
 * queue.addMesh(ballMesh, Matrix4.createTranslation(0, 0.5, 0), { lineId: 1 });
 * queue.addMesh(ballMesh, Matrix4.createTranslation(1.2, 0.5, 0), { lineId: 2, alpha: 0.5 });
 * queue.drawShadows(renderer, shadowMap);
 * queue.draw(renderer, camera);
 */


//==============================================================================
// 전역 변수 목록.
//==============================================================================
const sortIdTable = new System.WeakMap(); // 정렬 번호. (셰이더, 재질, 모형, 텍스처마다 처음 본 차례)
let nextSortId = 1;


//==============================================================================
// 정렬 번호 읽기. (객체마다 처음 본 차례로 매긴다, 없으면 0)
//==============================================================================
/**
 * @param { any } value - 셰이더, 재질, 모형, 텍스처 같은 객체.
 * @returns { number } 정렬 번호.
 */
function readSortId(value) {
	if (value === undefined || value === null || typeof value !== "object") {
		return 0;
	}
	let sortId = sortIdTable.get(value);
	if (sortId === undefined) {
		sortId = nextSortId;
		nextSortId += 1;
		sortIdTable.set(value, sortId);
	}
	return sortId;
}


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 그림자 캐시에서 드리우개를 움직이지 않는 것으로 굽기까지 그대로여야 하는 프레임 수. (자주 섰다 움직이는 것이 구운 판을 자꾸 다시 굽지 않게)
const SHADOW_STATIC_FRAME_COUNT = 30;
const DRAW_PART_OUTLINE = 1; // drawMeshBatch 가 그릴 것: 바깥선 껍데기. (ToonRenderer 와 같은 값)
const DRAW_PART_BODY = 2; // 몸.
const DRAW_PART_ALL = 3; // 둘 다. (그림자 패스면 깊이)
const INSTANCE_BUFFER_SPHERE = [0, 0, 0, 0]; // addMeshInstanceBuffer 의 경계 구 칸. (다시 쓴다)
const DISSOLVE_SHAPE_VALUES = new System.Float64Array(DISSOLVE_SHAPE_FLOAT_COUNT); // 드리우개 기록에 넣을 디졸브 값 칸. (다시 쓴다)
const UV_MOTION_VALUES = new System.Float64Array(UV_MOTION_FLOAT_COUNT); // 드리우개 기록이 견줄 텍스처 좌표 움직임의 값 칸.
const HIDDEN_DEPTH_COMPARE_INDEX_LIST = ["never", "greater", "notEqual", "greaterEqual"].map(readCompareFunctionIndex); // 보이는 앞면을 그리지 않는 깊이 비교. (선의 판에서 뺀다)
const SORT_KEY_COUNT = 6; // 불투명한 것 하나의 정렬 열쇠 수. (그리기 차례 값, 셰이더, 재질, 모형, 바탕색 텍스처, 재질 블록)
// 재질 추가 패스. (불투명한 몸을 다 그리고 단계 afterOpaque 뒤에 이 차례로 패스마다 몸과 같은 묶음을 그린다, 유니티 URP 가 LightMode 패스마다 그리는 꼴, 툰 바깥선 껍데기가 첫 쓰임)
const MATERIAL_EXTRA_PASS_LIST = System.Object.freeze([ShaderPass.outline]);


//==============================================================================
// 그리기 하나가 쓰는 셰이더 읽기. (렌더러가 그 재질을 그리는 Shader)
// - 재질이 셰이더를 들었으면(LitMaterial 의 "vanilla/litMesh", UnlitMaterial 의 "vanilla/unlit") 그것이고, 아니면 렌더러의 셰이더(ToonRenderer 는 "vanilla/toon")다.
//==============================================================================
/**
 * @param { object } renderer - ToonRenderer.
 * @param { object | null } material - 그리기 꼴의 재질.
 * @returns { object } Shader.
 */
function readItemShader(renderer, material) {
	const materialShader = material !== null ? material.getShader() : null;
	return materialShader !== null ? materialShader : renderer.getShader();
}


//==============================================================================
// 드리우개 기록 쓰기. (그림자 깊이에 닿는 값을 기록과 견주고 새 값으로 바꾼다, 다르면 true)
// - 모형, 재질, 면 버리기, 모형 행렬이나 인스턴스 행렬, 관절 행렬, 모프 가중치, 번호 버퍼의 범위, 화면 밖 거르기, 뒤집기, LOD 교차 페이드 값, 디졸브의 녹는 자리를 정하는 값. (틴트, 색, 바깥선 같은 것은 깊이에 닿지 않는다)
//==============================================================================
/**
 * @param { object } record - { mesh, material, values Float32Array, stableFrameCount, isStatic }
 * @param { object } item - 담은 것 하나.
 * @returns { boolean } 앞의 프레임과 다르면 true.
 */
function writeCasterRecord(record, item) {
	const state = item.state;
	const material = state[DRAW_STATE_MATERIAL];
	const jointMatrices = state[DRAW_STATE_JOINT_MATRICES];
	const instanceBuffer = item.instanceBuffer;
	const matrixCount = instanceBuffer !== null ? 0 : (item.instances !== null ? item.instances.length : 1);
	const morphWeights = readActiveMorphWeights(item.mesh, state[DRAW_STATE_MORPH_WEIGHTS]);
	// 알파 시험 드리우개는 재질 블록(불투명도, alphaCutoff, UV)과 바탕 텍스처, 인스턴스 틴트 알파도 그림자 모양이다. (아니면 보지 않는다)
	const alphaTestBlock = item.alphaTestBlock;
	const alphaTestTexture = alphaTestBlock !== null ? state[DRAW_STATE_BASE_COLOR_TEXTURE] : null;
	const tintCount = alphaTestBlock !== null && item.instances !== null ? matrixCount : 0;
	// 디졸브를 켠 드리우개는 녹은 자리가 그림자 모양이다. (모드, 진행, 부드러움, 원점, 방향, 잡음, 마스크의 텍스처 좌표 옮김, 마스크 텍스처)
	const isDissolved = state[DRAW_STATE_DISSOLVE_AMOUNT] > 0;
	const dissolveTexture = isDissolved ? readDissolveMaskTexture(item.options) : null;
	// 알파 시험 드리우개의 텍스처 좌표 움직임도 그림자 모양이다. (돌림, 중심, 축, 마스크 텍스처, 옮김은 재질 블록에 있다)
	const uvMotion = alphaTestBlock !== null ? state[DRAW_STATE_UV_MOTION] : null;
	const uvMotionTexture = uvMotion !== null ? readUvMotionMaskTexture(uvMotion) : null;
	const valueCount = (uvMotion !== null ? UV_MOTION_FLOAT_COUNT : 0) + 8 + matrixCount * 16 + tintCount + (instanceBuffer !== null ? 1 : 0) + (jointMatrices !== null ? jointMatrices.length : 0) + (morphWeights !== null ? morphWeights.length : 0) + (isDissolved ? DISSOLVE_SHAPE_FLOAT_COUNT : 0);
	const generation = instanceBuffer !== null ? instanceBuffer.generation : -1;
	const cullMode = state[DRAW_STATE_CULL_MODE]; // 뒷면도 드리우는지. (재질의 값이 바뀐 것도 여기서 본다)
	let isChanged = record.mesh !== item.mesh || record.material !== material || record.cullMode !== cullMode || record.instanceBuffer !== instanceBuffer || record.generation !== generation || record.alphaTestBlock !== alphaTestBlock || record.alphaTestTexture !== alphaTestTexture || record.dissolveTexture !== dissolveTexture || record.uvMotionTexture !== uvMotionTexture;
	record.mesh = item.mesh;
	record.material = material;
	record.cullMode = cullMode;
	record.instanceBuffer = instanceBuffer;
	record.generation = generation;
	record.alphaTestBlock = alphaTestBlock;
	record.alphaTestTexture = alphaTestTexture;
	record.dissolveTexture = dissolveTexture;
	record.uvMotionTexture = uvMotionTexture;
	if (record.values.length !== valueCount) {
		record.values = new System.Float32Array(valueCount);
		isChanged = true;
	}
	const values = record.values;
	isChanged = writeRecordValue(values, 0, matrixCount) || isChanged;
	isChanged = writeRecordValue(values, 1, state[DRAW_STATE_INDEX_START]) || isChanged;
	isChanged = writeRecordValue(values, 2, state[DRAW_STATE_INDEX_COUNT]) || isChanged;
	isChanged = writeRecordValue(values, 3, state[DRAW_STATE_IS_CULLED] ? 1 : 0) || isChanged;
	isChanged = writeRecordValue(values, 4, state[DRAW_STATE_IS_MIRRORED]) || isChanged;
	isChanged = writeRecordValue(values, 5, jointMatrices !== null ? jointMatrices.length : -1) || isChanged;
	let index = 6;
	if (instanceBuffer !== null) {
		isChanged = writeRecordValue(values, index, item.instanceCount) || isChanged;
		index += 1;
	}
	else if (item.instances !== null) {
		const instances = item.instances;
		for (let instanceIndex = 0; instanceIndex < instances.length; ++instanceIndex) {
			isChanged = writeRecordValues(values, index, instances[instanceIndex].modelMatrix.getElements(), 16) || isChanged;
			index += 16;
		}
		for (let instanceIndex = 0; instanceIndex < tintCount; ++instanceIndex) {
			const tintColor = instances[instanceIndex].tintColor;
			isChanged = writeRecordValue(values, index, tintColor !== undefined ? tintColor[3] : 1) || isChanged;
			index += 1;
		}
	}
	else {
		isChanged = writeRecordValues(values, index, item.modelMatrix.getElements(), 16) || isChanged;
		index += 16;
	}
	if (jointMatrices !== null) {
		isChanged = writeRecordValues(values, index, jointMatrices, jointMatrices.length) || isChanged;
		index += jointMatrices.length;
	}
	// 모프 가중치. (모프를 쓰지 않으면 -1 하나, 쓰면 수와 값, readActiveMorphWeights)
	isChanged = writeRecordValue(values, index, morphWeights !== null ? morphWeights.length : -1) || isChanged;
	index += 1;
	if (morphWeights !== null) {
		isChanged = writeRecordValues(values, index, morphWeights, morphWeights.length) || isChanged;
		index += morphWeights.length;
	}
	// LOD 교차 페이드 값. (디더가 그림자 깊이의 모양을 바꾼다)
	isChanged = writeRecordValue(values, index, state[DRAW_STATE_LOD_FADE]) || isChanged;
	index += 1;
	if (isDissolved) {
		writeDissolveShapeValues(DISSOLVE_SHAPE_VALUES, item.options);
		isChanged = writeRecordValues(values, index, DISSOLVE_SHAPE_VALUES, DISSOLVE_SHAPE_FLOAT_COUNT) || isChanged;
		index += DISSOLVE_SHAPE_FLOAT_COUNT;
	}
	if (uvMotion !== null) {
		writeUvMotionUniformValues(UV_MOTION_VALUES, uvMotion);
		isChanged = writeRecordValues(values, index, UV_MOTION_VALUES, UV_MOTION_FLOAT_COUNT) || isChanged;
	}
	isChanged = writeCasterWorldOffsets(record, item) || isChanged;
	return isChanged;
}

//==============================================================================
// 드리우개 기록의 64 비트 월드 옮김 쓰기. (꼴의 worldOffset 과 인스턴스마다의 worldOffset, 32 비트 기록 칸에 넣으면 큰 좌표의 작은 움직임을 놓쳐 따로 든다)
// - 옮김이 하나도 없으면 기록하지 않는다. (예전과 같은 기록)
//==============================================================================
/**
 * @param { object } record - 드리우개 기록. (worldOffsets 칸을 쓴다)
 * @param { object } item - 담은 것 하나.
 * @returns { boolean } 앞의 프레임과 다르면 true.
 */
function writeCasterWorldOffsets(record, item) {
	const instances = item.instances;
	let hasWorldOffset = isWorldOffset(item.options.worldOffset);
	if (instances !== null) {
		for (let instanceIndex = 0; instanceIndex < instances.length && !hasWorldOffset; ++instanceIndex) {
			hasWorldOffset = isWorldOffset(instances[instanceIndex].worldOffset);
		}
	}
	const previousOffsets = record.worldOffsets !== undefined ? record.worldOffsets : null;
	if (!hasWorldOffset) {
		record.worldOffsets = null;
		return previousOffsets !== null;
	}
	const valueCount = 3 + (instances !== null ? instances.length * 3 : 0);
	let offsets = previousOffsets;
	let isChanged = false;
	if (offsets === null || offsets.length !== valueCount) {
		offsets = new System.Float64Array(valueCount);
		record.worldOffsets = offsets;
		isChanged = true;
	}
	isChanged = writeWorldOffsetValues(offsets, 0, item.options.worldOffset) || isChanged;
	if (instances !== null) {
		for (let instanceIndex = 0; instanceIndex < instances.length; ++instanceIndex) {
			isChanged = writeWorldOffsetValues(offsets, 3 + instanceIndex * 3, instances[instanceIndex].worldOffset) || isChanged;
		}
	}
	return isChanged;
}

//==============================================================================
// 64 비트 수 셋을 32 비트 칸 여섯에 나눠 쓰기. (높은 자리 셋, 낮은 자리 셋, 열쇠에서 큰 좌표의 작은 차이를 놓치지 않게)
//==============================================================================
/**
 * @param { Float32Array } values - 쓸 칸.
 * @param { number } offset - 첫 자리.
 * @param { ArrayLike<number> } source - [x, y, z]
 */
function writeSplitValues(values, offset, source) {
	for (let index = 0; index < 3; ++index) {
		const value = source[index];
		const high = System.Math.fround(value);
		values[offset + index] = high;
		values[offset + 3 + index] = value - high;
	}
}

//==============================================================================
// 월드 옮김 셋 쓰기. (없으면 0, 다르면 바꾸고 true)
//==============================================================================
/**
 * @param { Float64Array } values - 쓸 칸.
 * @param { number } offset - 첫 자리.
 * @param { Array<number> | null | undefined } worldOffset - [x, y, z] 나 없음.
 * @returns { boolean } 달랐으면 true.
 */
function writeWorldOffsetValues(values, offset, worldOffset) {
	let isChanged = false;
	for (let index = 0; index < 3; ++index) {
		const value = isWorldOffset(worldOffset) ? worldOffset[index] : 0;
		if (values[offset + index] !== value) {
			values[offset + index] = value;
			isChanged = true;
		}
	}
	return isChanged;
}

//==============================================================================
// 월드 옮김이 있는지. (undefined 와 null 이 아니면)
//==============================================================================
/**
 * @param { Array<number> | null | undefined } worldOffset - 그리기 꼴의 worldOffset.
 * @returns { boolean } 있으면 true.
 */
function isWorldOffset(worldOffset) {
	return worldOffset !== undefined && worldOffset !== null;
}

//==============================================================================
// 두 월드 옮김이 같은지. (둘 다 없으면 같다, 하나만 있으면 다르다)
//==============================================================================
/**
 * @param { Array<number> | null | undefined } worldOffset - 앞의 것.
 * @param { Array<number> | null | undefined } otherWorldOffset - 견줄 것.
 * @returns { boolean } 같으면 true.
 */
function isSameWorldOffset(worldOffset, otherWorldOffset) {
	const hasWorldOffset = isWorldOffset(worldOffset);
	if (!hasWorldOffset || !isWorldOffset(otherWorldOffset)) {
		return hasWorldOffset === isWorldOffset(otherWorldOffset);
	}
	return worldOffset[0] === otherWorldOffset[0] && worldOffset[1] === otherWorldOffset[1] && worldOffset[2] === otherWorldOffset[2];
}

//==============================================================================
// 렌더 원점에서 잰 보기 깊이. (카메라 상대 보기의 원소와 64 비트 자리, 비치는 것의 차례)
//==============================================================================
/**
 * @param { ArrayLike<number> } viewElements - 보기 행렬의 원소. (renderOrigin 을 뺀 점을 받는 것)
 * @param { Array<number> } renderOrigin - 렌더 원점. [x, y, z]
 * @param { object } position - { x, y, z } 월드 자리.
 * @returns { number } 보는 쪽으로 잰 깊이.
 */
function readRelativeViewDepth(viewElements, renderOrigin, position) {
	const relativeX = position.x - renderOrigin[0];
	const relativeY = position.y - renderOrigin[1];
	const relativeZ = position.z - renderOrigin[2];
	return -(viewElements[2] * relativeX + viewElements[6] * relativeY + viewElements[10] * relativeZ + viewElements[14]);
}

//==============================================================================
// 드리우개 기록의 값 하나 쓰기. (float 로 맞춘 값이 다르면 바꾸고 true)
//==============================================================================
/**
 * @param { Float32Array } values - 기록의 값.
 * @param { number } index - 자리.
 * @param { number } value - 새 값.
 * @returns { boolean } 달랐으면 true.
 */
function writeRecordValue(values, index, value) {
	const rounded = System.Math.fround(value);
	if (values[index] !== rounded) {
		values[index] = rounded;
		return true;
	}
	return false;
}

//==============================================================================
// 드리우개 기록의 값 여럿 쓰기. (writeRecordValue 를 count 번, 클로저와 객체를 짓지 않는다)
//==============================================================================
/**
 * @param { Float32Array } values - 기록의 값.
 * @param { number } offset - 첫 자리.
 * @param { ArrayLike<number> } source - 새 값.
 * @param { number } count - 수.
 * @returns { boolean } 하나라도 달랐으면 true.
 */
function writeRecordValues(values, offset, source, count) {
	let isChanged = false;
	for (let index = 0; index < count; ++index) {
		const rounded = System.Math.fround(source[index]);
		if (values[offset + index] !== rounded) {
			values[offset + index] = rounded;
			isChanged = true;
		}
	}
	return isChanged;
}

//==============================================================================
// 비치는 덩어리 차례. (그리기 차례 값이 작은 것부터, 같으면 가운데 깊이가 먼 것부터, 둘 다 같으면 차례 그대로, Array.prototype.sort 는 안정 정렬)
// - 덩어리의 그리기 차례 값은 담긴 것 가운데 가장 작은 값이다. (유니티가 비치는 것을 렌더 큐 다음에 거리로 정렬하는 꼴)
//==============================================================================
/**
 * @param { object } entry - 덩어리.
 * @param { object } other - 견줄 덩어리.
 * @returns { number } 정렬 값.
 */
function compareTransparentEntry(entry, other) {
	return entry.renderQueue - other.renderQueue || other.averageDepth - entry.averageDepth;
}

//==============================================================================
// 목록 길이 맞추기. (다를 때만, 칸에 차례로 쓴 뒤 부른다)
// - 프레임마다 length = 0 으로 비우고 push 하면 V8 이 칸(16 개 넘게 잡은 것)을 놓고 다시 잡는다. 칸에 쓰고 길이만 맞추면 수가 그대로인 프레임은 할당이 없다.
//==============================================================================
/**
 * @param { Array<any> } list - 목록.
 * @param { number } length - 길이.
 */
function setListLength(list, length) {
	if (list.length !== length) {
		list.length = length;
	}
}

//==============================================================================
// 자동 인스턴싱으로 묶을 수 있는지. (같은 모형, 같은 재질 블록, 같은 감기, 선 번호와 묶음 말고 푼 칸이 모두 같은 보통 모형 하나씩)
//==============================================================================
/**
 * @param { object } item - 담은 것.
 * @param { object } other - 견줄 담은 것.
 * @returns { boolean } 묶을 수 있으면 true.
 */
function isBatchableItem(item, other) {
	return other.mesh === item.mesh && other.modelMatrix !== null && other.instances === null && other.instanceBuffer === null && other.materialBlock === item.materialBlock && other.mirrorSign === item.mirrorSign && other.isReflectionShare === item.isReflectionShare && isSameBatchState(item.state, other.state) && isSameWorldOffset(item.options.worldOffset, other.options.worldOffset);
}


//==============================================================================
// 같은 수 묶음인지. (null 이면 다르다)
//==============================================================================
/**
 * @param { Float32Array | null } values - 앞의 값.
 * @param { Float32Array } other - 지금 값.
 * @returns { boolean } 길이와 값이 모두 같으면 true.
 */
function isSameValues(values, other) {
	if (values === null || values.length !== other.length) {
		return false;
	}
	for (let index = 0; index < values.length; ++index) {
		if (values[index] !== other[index]) {
			return false;
		}
	}
	return true;
}


//==============================================================================
// 전역 상수 목록.
//==============================================================================
/**
 * 그리기 줄의 단계. (addPass 의 콜백을 부를 자리, 옛 이름 ToonDrawStage 는 같은 객체)
 * - beforeOpaque: 불투명한 몸 앞. (평면 거울에 비친 모습)
 * - afterOpaque: 불투명한 몸 뒤, 배경 하늘(LightEnvironment.setSkyVisible)과 재질 추가 패스(툰 바깥선 껍데기) 앞.
 * - afterOutline: 재질 추가 패스(툰 바깥선 껍데기)와 화면 공간 바깥선 뒤, 비치는 것 앞.
 * - afterTransparent: 비치는 것 뒤. (효과)
 * - afterPostProcess: 후처리(톤매핑, 블룸, 색 보정) 뒤, FXAA 앞. (setPostProcess 로 맡긴 PostProcessStack 의 end 가 부른다, 화면 색, 씬 깊이)
 *   꼴의 isDrawnAfterPostProcess 로 보낸 모형보다 먼저 부른다. 여기서 깊이를 비우면 그 모형들이 장면에 가리지 않고 늘 위에 보인다.
 * @example <caption>불투명한 것 뒤에 하늘 그리기</caption>
 * import { DrawQueue3D, DrawStage3D } from "./vanilla.js";
 * const queue = new DrawQueue3D();
 * queue.addPass(DrawStage3D.afterOpaque, (renderer, webGL2RenderingContext) => {
 * 	webGL2RenderingContext.depthMask(false);
 * });
 */
export const DrawStage3D = System.Object.freeze({
	beforeOpaque: "beforeOpaque", // 불투명한 몸 앞.
	afterOpaque: "afterOpaque", // 불투명한 몸 뒤, 재질 추가 패스 앞.
	afterOutline: "afterOutline", // 재질 추가 패스와 화면 공간 바깥선 뒤, 비치는 것 앞.
	afterTransparent: "afterTransparent", // 비치는 것 뒤.
	afterPostProcess: "afterPostProcess", // 후처리(톤매핑, 블룸, 색 보정) 뒤, FXAA 앞.
});


//==============================================================================
// 남겨 두는 그리기 항목. (모형, 모형 행렬, 꼴을 쥐고 꼴을 푼 것을 기억한다, 프레임마다 DrawQueue3D.addItem 으로 담는다)
// - 유니티 MeshRenderer, 언리얼 프리미티브 컴포넌트 꼴이다. 한 번 짓고 쥐어 두면 그리기 줄이 꼴 객체를 프레임마다 견주거나 풀지 않는다.
//   부품이 많은 모형은 부품마다 하나씩 짓는다. (재질 범위의 indexStart, indexCount 를 꼴에)
// - 꼴은 넘긴 객체를 그대로 쥔다. (복사하지 않는다) 꼴을 고치면 바뀜 표시가 있어야 다시 푼다:
//   setOption(이름, 값) 이나 setOptions(새 꼴) 은 스스로 표시한다. 꼴 객체의 값(틴트 배열의 수까지)을 그 자리에서 고쳤으면 markDirty() 를 부른다.
// - 모형 행렬은 복사해 쥔다. 바꾸면 setModelMatrix 로 넘긴다. (그 자리에서 고친 행렬도 다시 넘긴다, 쥔 행렬을 고치지 않는다)
//   바뀐 것(모형, 행렬, 꼴)이 없는 항목은 그림자 캐시(ShadowUpdateMode.onChange)도 견주지 않는다. (뼈대 행렬이 있으면 견준다)
// - addMesh 와 화면이 같다. 꼴은 addMesh 의 꼴과 같다. (ToonRenderer.drawMesh 의 꼴과 castsShadow, castsCharacterShadow, group, isDepthPrepassed, lineId, hasScreenOutline, hasCreaseLine, depthRimStrength, screenReflection, isHairShadowCaster, receivesHairShadow, isDrawnAfterPostProcess)
// - 옛 이름 ToonDrawItem 은 같은 클래스다.
//==============================================================================
/**
 * @example <caption>꼴을 바꿀 때만 표시하기</caption>
 * import { DrawItem3D, Matrix4 } from "./vanilla.js";
 * const options = { tintColor: [1, 1, 1, 1], lineId: 7 };
 * const drawItem = new DrawItem3D(null, Matrix4.createIdentity(), options);
 * drawItem.setOption("emissiveIntensity", 0.5);
 * options.tintColor[0] = 0.5;
 * drawItem.markDirty();
 */
export class DrawItem3D {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object | null } */ #mesh; // ToonRenderer.createMesh 의 결과.
	/** @private @type { Matrix4 } */ #modelMatrix; // 모형 행렬. (복사해 쥔 것)
	/** @private @type { object } */ #options; // 그리기 꼴. (쥔 것)
	/** @private @type { boolean } */ #isDirty; // 꼴을 다시 풀어야 하는지.
	/** @private @type { number } */ #changeSerial; // 모형, 행렬, 꼴이 바뀔 때마다 오르는 번호. (그림자 캐시가 견주지 않을 때 쓴다)
	/** @private @type { object | null } */ #entry; // 렌더러가 푼 기억 칸. (꼴 객체마다 기억하지 않고 이 항목이 쥔다)
	/** @private @type { object | null } */ #renderer; // 기억 칸을 푼 렌더러.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object | null } mesh - ToonRenderer.createMesh 의 결과.
	 * @param { Matrix4 } modelMatrix - 모형 행렬. (복사한다)
	 * @param { object } [options] - DrawQueue3D.addMesh 와 같은 꼴.
	 */
	constructor(mesh, modelMatrix, options = {}) {
		this.#mesh = mesh;
		this.#modelMatrix = new Matrix4();
		this.#modelMatrix.copyFrom(modelMatrix);
		this.#options = options;
		this.#isDirty = true;
		this.#changeSerial = 0;
		this.#entry = null;
		this.#renderer = null;
	}

	//==============================================================================
	// 모형 반환.
	//==============================================================================
	/**
	 * @returns { object | null } 모형.
	 */
	getMesh() {
		return this.#mesh;
	}

	//==============================================================================
	// 모형 바꾸기. (꼴은 그대로)
	//==============================================================================
	/**
	 * @param { object | null } mesh - ToonRenderer.createMesh 의 결과.
	 * @example <caption>모형 바꾸기</caption>
	 * import { DrawItem3D, Matrix4 } from "./vanilla.js";
	 * const drawItem = new DrawItem3D(null, Matrix4.createIdentity(), {});
	 * drawItem.setMesh(null);
	 */
	setMesh(mesh) {
		this.#mesh = mesh;
		this.#changeSerial += 1;
	}

	//==============================================================================
	// 모형 행렬 반환. (쥔 것, 읽기만 한다, 바꾸려면 setModelMatrix)
	//==============================================================================
	/**
	 * @returns { Matrix4 } 모형 행렬.
	 */
	getModelMatrix() {
		return this.#modelMatrix;
	}

	//==============================================================================
	// 모형 행렬 바꾸기. (값을 복사해 쥔다, 같은 값이면 바뀐 것으로 치지 않는다)
	//==============================================================================
	/**
	 * @param { Matrix4 } modelMatrix - 모형 행렬. (복사한다)
	 * @example <caption>모형 행렬 바꾸기</caption>
	 * import { DrawItem3D, Matrix4 } from "./vanilla.js";
	 * const drawItem = new DrawItem3D(null, Matrix4.createIdentity(), {});
	 * drawItem.setModelMatrix(Matrix4.createTranslation(1, 0, 0));
	 */
	setModelMatrix(modelMatrix) {
		const elements = this.#modelMatrix.getElements();
		const otherElements = modelMatrix.getElements();
		for (let index = 0; index < 16; ++index) {
			if (elements[index] !== otherElements[index]) {
				elements.set(otherElements);
				this.#changeSerial += 1;
				return;
			}
		}
	}

	//==============================================================================
	// 꼴 반환. (쥔 객체, 그 자리에서 고쳤으면 markDirty)
	//==============================================================================
	/**
	 * @returns { object } 그리기 꼴.
	 */
	getOptions() {
		return this.#options;
	}

	//==============================================================================
	// 꼴 바꾸기. (새 꼴 객체를 쥐고 바뀜 표시)
	//==============================================================================
	/**
	 * @param { object } options - DrawQueue3D.addMesh 와 같은 꼴.
	 * @example <caption>꼴 통째로 바꾸기</caption>
	 * import { DrawItem3D, Matrix4 } from "./vanilla.js";
	 * const drawItem = new DrawItem3D(null, Matrix4.createIdentity(), { lineId: 1 });
	 * drawItem.setOptions({ lineId: 1, alpha: 0.5 });
	 */
	setOptions(options) {
		this.#options = options;
		this.markDirty();
	}

	//==============================================================================
	// 꼴의 칸 하나 바꾸기. (쥔 꼴 객체의 칸을 고치고 바뀜 표시, undefined 면 칸을 지운다)
	//==============================================================================
	/**
	 * @param { string } name - 꼴의 칸 이름. (tintColor, emissiveIntensity, alpha 같은 것)
	 * @param { any } value - 값. (undefined 면 칸을 지워 기본값으로)
	 * @example <caption>틴트 바꾸기</caption>
	 * import { DrawItem3D, Matrix4 } from "./vanilla.js";
	 * const drawItem = new DrawItem3D(null, Matrix4.createIdentity(), { lineId: 1 });
	 * drawItem.setOption("tintColor", [1, 0.6, 0.6, 1]);
	 */
	setOption(name, value) {
		if (value === undefined) {
			delete this.#options[name];
		}
		else {
			this.#options[name] = value;
		}
		this.markDirty();
	}

	//==============================================================================
	// 바뀜 표시. (꼴 객체의 값을 그 자리에서 고친 뒤 부른다, 다음에 담을 때 다시 푼다)
	//==============================================================================
	/**
	 * @example <caption>그 자리에서 고친 뒤 표시</caption>
	 * import { DrawItem3D, Matrix4 } from "./vanilla.js";
	 * const options = { tintColor: [1, 1, 1, 1] };
	 * const drawItem = new DrawItem3D(null, Matrix4.createIdentity(), options);
	 * options.tintColor[1] = 0.5;
	 * drawItem.markDirty();
	 */
	markDirty() {
		this.#isDirty = true;
		this.#changeSerial += 1;
	}

	//==============================================================================
	// 바뀜 표시가 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } 다음에 담을 때 꼴을 다시 풀면 true.
	 */
	isDirty() {
		return this.#isDirty;
	}

	//==============================================================================
	// 바뀜 번호 반환. (모형, 행렬, 꼴이 바뀔 때마다 오른다, 그림자 캐시가 견주지 않을 때 쓴다)
	//==============================================================================
	/**
	 * @returns { number } 바뀜 번호.
	 * @private
	 */
	getChangeSerial() {
		return this.#changeSerial;
	}

	//==============================================================================
	// 기억 칸 읽기. (그리기 줄이 부른다, 바뀜 표시나 렌더러가 바뀌었을 때만 다시 푼다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @returns { object } 기억 칸.
	 * @private
	 */
	readDrawEntry(renderer) {
		if (this.#renderer !== renderer) {
			this.#renderer = renderer;
			this.#entry = null;
			this.#isDirty = true;
		}
		if (this.#isDirty) {
			this.#entry = renderer.writeHeldDrawEntry(this.#entry, this.#options, true);
			this.#isDirty = false;
			return this.#entry;
		}
		return renderer.readHeldDrawEntry(this.#entry);
	}
}


//==============================================================================
// 3D 그리기 줄. (한 프레임에 그릴 모형을 담아 두었다가 ToonRenderer 로 차례를 맞춰 그린다, 재질을 아는 줄, 옛 이름 ToonDrawQueue 는 같은 클래스)
// - 차례: (그림자: 재질의 ShadowCaster 패스) → (앞머리 그림자의 머리카락 깊이 판) → (화면 공간 바깥선의 선의 판: 재질의 DepthNormals 패스) → 단계 beforeOpaque → 불투명한 몸 → 앞머리 그림자 → afterOpaque → 배경 하늘 → 재질 추가 패스(툰 바깥선 껍데기) → 화면 공간 바깥선 → afterOutline
//   → 비치는 것(그리기 차례 값, 카메라에서 먼 것부터, 깊이는 쓰지 않음) → afterTransparent.
//   몸을 다 그린 뒤 재질 추가 패스를 패스마다 몰아 그려 프로그램을 덜 바꾸고, 비치는 것은 뒤의 것이 비쳐 보이게 맨 끝에 먼 것부터 섞는다.
// - 재질: 꼴의 material 이 LitMaterial, UnlitMaterial 이면 그 셰이더로, ToonMaterial 이거나 없으면 툰으로 그린다. 한 줄에 섞어 담아도 같은 빛 묶음의 장면 빛과 그림자를 받고, 같은 그림자 판에 드리우고, 같은 선의 판과 후처리를 지난다.
// - 재질 추가 패스: 재질의 셰이더가 내는 추가 패스(ShaderPass.outline)를 불투명한 몸과 같은 묶음으로 그린다. 툰 바깥선 껍데기가 첫 쓰임이다. (꼴의 hasOutline, 모형에 바깥선 껍데기가 있을 때)
// - 불투명한 것(몸, 재질 추가 패스, 그림자 깊이)은 그리기 차례 값(꼴의 renderQueue, 재질의 getRenderQueue, 정하지 않았으면 불투명 2000, 알파 시험 2450), 셰이더, 재질, 모형, 바탕색 텍스처로 정렬해 그린다. (같은 것끼리는 담은 차례, 유니티 SRP Batcher 처럼 상태를 덜 바꾼다)
//   깊이 시험(LEQUAL)으로 가장 가까운 것이 남으므로 화면은 담은 차례와 같다. 깊이가 꼭 같은 면(겹친 평면)만 나중에 그린 것이 이겨 차례가 드러난다.
//   그런 것은 한 모형으로 합치거나 깊이를 띄운다. 비치는 것은 지금처럼 먼 것부터 담은 차례로 그린다.
//   스텐실(꼴의 stencilState)에 기대는 그리기는 그리는 차례가 화면을 바꾸니 renderQueue 로 차례를 정한다. 스텐실과 깊이 비교 값이 다른 것은 자동 인스턴싱으로 묶지 않는다.
//   가짜 그림자(isFakeShadow)는 비치는 것으로 다루고 그리기 차례 값이 2500 이라 비치는 것 가운데 먼저 그린다. 그림자를 드리우지 않고 선의 판에 들지 않는다.
//   알파 시험(alphaCutoff 를 준 것)과 디졸브를 켠 것은 순 불투명한 것을 다 그린 뒤에 같은 열쇠 차례로 그린다. (유니티 렌더 큐 AlphaTest 2450 이 Geometry 2000 다음인 꼴)
// - 비치는 것: 그릴 때의 alpha 나 tintColor 의 알파가 1 보다 작거나 blendMode 가 alpha 가 아닌 것. 바깥선 껍데기도 함께(hasOutline) 그린다.
// - 묶음: options.group 이 같은 비치는 것은 한 덩어리로 가운데 깊이(담긴 것의 평균)로 정렬하고 담은 차례로 그린다.
//   options.isDepthPrepassed 가 묶음 안에 하나라도 있으면 그 덩어리는 깊이만 먼저 그린 뒤 같은 깊이(LEQUAL)인 화소에만 색을 칠한다.
//   여러 부품이 겹친 홀로그램이 두 겹으로 밝지 않고 한 덩어리로 비친다. 덩어리끼리는 먼 것부터라 서로 비친다.
// - 화면 공간 바깥선: setScreenOutline(ScreenOutline) 을 주면 draw 가 몸 앞에 불투명한 것을 선의 판에 그리고, 바깥선 껍데기 뒤에 섞는다.
//   번호는 options.lineId (주지 않으면 담은 차례 + 1, 인스턴스는 instances[i].lineId, 인스턴스 버퍼는 꼴의 instanceLineId 칸이 먼저), 모형마다 options.hasScreenOutline, options.hasCreaseLine 으로 끄고 켠다.
//   선의 판에는 셰이더가 DepthNormals 패스(ShaderPass.depthNormals)를 내는 불투명한 것만 그린다. (비치는 것과 후처리 뒤 그리기는 뺀다) 양면 재질의 뒷면과 알파 문턱으로 뚫린 구멍은 몸과 같다. 화면 사각형(ToonRenderer.setScreenRect)이 있으면 그 사각형을 선의 판의 그리는 영역으로 쓴다.
// - 모서리 어둠: setPostProcess(PostProcessStack) 를 주고 후처리에서 setAmbientOcclusion 을 켜면 선의 판 뒤, 몸 앞에 셈해 렌더러에 걸고 endFrame 뒤에 푼다. (바깥선이 없으면 선 없이 선의 판만 그린다)
// - 깊이 림: 후처리에서 setDepthRim 을 켜면 불투명한 몸과 하늘 뒤, 바깥선 앞에 그린다. 그리기마다의 세기는 꼴 depthRimStrength(0 ~ 1, 기본 1)다. (선 번호에 거는 값이라 같은 lineId 를 나눠 쓰는 그리기는 세기도 나눠 쓴다)
// - 표면 아래 흐림: 후처리에서 setSubsurfaceScattering 을 켜면 피부 재질(SkinMaterial 의 피부 부위)의 확산 빛만 흐린다. 불투명한 몸 바로 뒤에 피부만 한 번 더 그려 셈한다. 받는 재질이 없으면 아무것도 하지 않는다.
// - 화면 공간 반사: 후처리에서 setScreenReflection 을 켜면 불투명한 몸과 하늘 뒤, 깊이 림 앞에 그린다. 그리기마다의 세기는 꼴 screenReflection(0 ~ 1)이고, 주지 않으면 LitMaterial 은 금속과 거칠기로 정하고 그 밖은 0 이다. 반사하는 것이 없으면 아무것도 하지 않는다. (선 번호에 거는 것은 깊이 림과 같다)
// - 앞머리 그림자: 머리카락에 꼴 isHairShadowCaster: true, 얼굴에 receivesHairShadow: true 를 주면 머리카락이 얼굴에 드리우는 또렷한 그림자를 그린다. 품질 단계에 따라 화면 공간 길이나 메시 길로 그리고, 거리와 색과 길은 setHairShadow 로 바꾼다.
// - 단계 콜백: addPass(stage, callback) 의 callback(renderer, webGL2RenderingContext) 를 그 자리에서 부른다. 부른 뒤 렌더러가 프레임의 그리기 상태를 다시 건다.
// - 인스턴스 묶음(addMeshInstanced)은 불투명이면 몸과 바깥선 껍데기를 한 번에 그리고, 비치면 인스턴스 자리의 가운데로 한 덩어리로 정렬한다.
//   인스턴스마다 걸러 그릴 때마다 올린다. (몸, 그림자, 선의 판이 같은 배열을 따로 올림) 오래 두는 것은 addMeshInstanceBuffer 로 한 번 올린 버퍼를 같이 쓴다.
// - 인스턴스 버퍼(addMeshInstanceBuffer)는 유니티 Graphics.RenderMeshInstanced 와 GraphicsBuffer, 고도 MultiMesh 꼴이다. 버퍼 전체의 경계로 통째 거르고 다시 올리지 않는다.
// - 그림자: drawShadows(renderer, shadowMap) 가 재질의 ShadowCaster 패스로 해의 그림자 깊이를 그린다. draw 보다 먼저 부른다.
//   드리우는 것은 불투명하고 꼴의 castsShadow 가 false 가 아니고 재질의 getCastsShadow 가 true 이며 셰이더가 ShadowCaster 패스를 내는 것이다.
//   그림자 판의 setUpdateMode(ShadowUpdateMode) 를 따른다. 기본 onChange 는 빛과 드리우개가 그대로면 다시 그리지 않고, 오래 그대로인 것은 구워 두고 움직이는 것만 덧그린다. (화면은 매 프레임 그린 것과 같다)
//   판이 캐릭터 칸을 켰으면(ShadowMap.setCharacterShadowEnabled) 꼴의 castsCharacterShadow 를 켠 것을 캐릭터 칸에도 그린다. 칸마다 드리우개와 구운 판을 따로 견주어, 캐릭터만 움직이면 장면 칸은 다시 그리지 않는다.
//   castsShadow 와 castsCharacterShadow 는 서로 상관없다. 캐릭터를 castsShadow: false, castsCharacterShadow: true 로 담으면 캐릭터 칸에만 드리운다. (receivesCharacterShadow 를 켠 그리기만 받는다)
//   점광과 스포트라이트 그림자는 drawLocalShadows(renderer, shadowAtlas) 가 아틀라스의 칸마다 같은 것을 그린다. (렌더러에 setLocalShadows 로 건다)
//   스킨 모형은 addSkinnedModel 로 담는다. 이 줄에 담지 않는 모형(SkinnedModelRenderer, HumanSkinRenderer 로 그리는 SkinnedModel)은 addShadowCaster 의 콜백에서 drawDepth 로 같은 판에 드리운다. 본 그리기는 addPass 의 콜백에서 그 렌더러의 draw 를 부른다.
// - 사용: 매 프레임 clear() → addMesh / addMeshInstanced / addMeshInstanceBuffer / addPass → (drawShadows) → draw(renderer, camera) 나 drawWithMatrices(renderer, 보기 행렬, 투영 행렬)
//   draw 는 renderer.beginFrameWithCamera(camera) 와 endFrame 을 스스로 부른다. drawWithMatrices 는 beginFrameWithMatrices 를 부른다. (직교 원 행렬 카메라)
//   화면 사각형(ToonRenderer.setScreenRect)은 그 전에 건다. clear 는 담은 모형과 단계 콜백을 모두 비운다. (화면 공간 바깥선은 그대로 둔다)
// - 담는 것은 행렬과 꼴의 참조다. draw 를 부를 때까지 고치지 않는다. (후처리 뒤 그리기가 있으면 후처리의 end 까지)
// - 후처리 뒤 그리기: 꼴에 isDrawnAfterPostProcess: true 를 준 모형은 장면(그림자, 선의 판, 모서리 어둠, 몸, 바깥선, 비치는 것)에서 빠지고,
//   setPostProcess 로 맡긴 PostProcessStack 의 end 에서 톤매핑, 블룸, 색 보정을 마친 화면 위, FXAA 앞에 그린다. (유니티 URP 의 AfterRenderingPostProcessing 에 Render Objects 로 거르는 꼴)
//   차례: 단계 afterPostProcess 콜백 → 불투명한 것(담은 차례) → 비치는 것(먼 것부터, 묶음과 깊이 먼저는 장면과 같다). 렌더러는 그동안 화면 색(setHdrOutput(false))을 내고 끝나면 되돌린다.
//   씬 깊이로 깊이 시험을 해 장면에 가린다. 늘 위에 보이려면 단계 afterPostProcess 에서 깊이를 비운다. 빛 셈은 장면과 같고 톤매핑만 거치지 않는다. 정한 색 그대로 내려면 빛을 받지 않는 부위(MeshBuilder.addPart 의 isUnlit)로 짓는다.
//   후처리를 맡기지 않으면 같은 프레임의 맨 끝(afterTransparent 뒤)에 그대로 그린다. (URP 도 후처리가 꺼져도 그 자리의 패스는 돈다)
//   draw 는 그 프레임의 보기 투영 행렬을 복사해 두고 후처리의 addAfterPostProcessPass 에 넣는다. 그 사이 렌더러 통계(getFrameStatistics)는 후처리 뒤 그리기의 것으로 바뀐다.
//==============================================================================
/**
 * @example <caption>모형마다 바깥선 꼴 정하기</caption>
 * import { ToonRenderer, DrawQueue3D, ScreenOutline, MeshBuilder, createBoxGeometry, createFacetedChunkGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const floorBuilder = new MeshBuilder();
 * floorBuilder.addPart(createBoxGeometry(8, 0.2, 8), Matrix4.createTranslation(0, -0.1, 0), "#708090", { hasOutline: false });
 * const floorMesh = renderer.createMesh(floorBuilder.readArrays());
 * const gemBuilder = new MeshBuilder();
 * gemBuilder.addPart(createFacetedChunkGeometry(0.5, [1, 0.9, 1.1], [1, 1, 1]), Matrix4.createTranslation(0, 0.5, 0), "#a0c0ff", { hasOutline: false });
 * const gemMesh = renderer.createMesh(gemBuilder.readArrays());
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 2, 4), Vector3.create(0, 0.4, 0), Vector3.create(0, 1, 0));
 * const queue = new DrawQueue3D();
 * queue.setScreenOutline(new ScreenOutline(webGL2RenderingContext));
 * queue.addMesh(floorMesh, Matrix4.createIdentity(), { lineId: 1, hasScreenOutline: false });
 * queue.addMesh(gemMesh, Matrix4.createIdentity(), { lineId: 2, hasCreaseLine: false });
 * queue.draw(renderer, camera);
 */
export class DrawQueue3D {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array<object> } */ #itemList; // 담은 칸. ({ mesh, modelMatrix, instances, instanceBuffer, instanceCount, options, isTransparent, depthPosition, depth }, 앞의 #itemCount 칸, 칸은 프레임마다 다시 쓴다)
	/** @private @type { Array<object> } */ #passList; // { stage, callback }
	/** @private @type { Array<object> } */ #outerCasterList; // 줄 밖 드리우개. ({ castsShadow, castsCharacterShadow, callback }, addShadowCaster)
	/** @private @type { object | null } */ #screenOutline; // ScreenOutline. (없으면 null)
	/** @private @type { object | null } */ #postProcess; // PostProcessStack. (모서리 어둠을 몸 앞에 셈한다, 없으면 null)
	/** @private @type { Array<object> | null } */ #opaqueItemList; // 정렬한 불투명한 것. (담거나 비우면 null, 처음 그릴 때 만든다)
	/** @private @type { number } */ #itemCount; // 담은 수. (#itemList 의 앞 칸만 쓴다, 뒤 칸은 다시 쓸 칸이다)
	/** @private @type { boolean } */ #isPassSkipped = false; // 단계 콜백을 건너뛸지. (막힌 프로브를 가리는 뒷면 패스)
	/** @private @type { number } */ #batchMatrixCount; // #batchMatrices 의 쓴 수. (배열 길이를 줄이지 않아 프레임마다 다시 잡지 않는다)
	/** @private @type { number } */ #extraPassBatchCount; // #extraPassBatches 의 쓴 수.
	/** @private @type { number } */ #lineMatrixCount; // #lineMatrices, #lineIds 의 쓴 수.
	/** @private @type { Int32Array } */ #sortKeys; // 앞의 정렬의 불투명한 것 열쇠. (하나에 그리기 차례 값, 셰이더, 재질, 모형, 텍스처, 재질 블록 번호 여섯, 담은 차례대로)
	/** @private @type { Int32Array } */ #sortOrder; // 앞의 정렬 차례. (불투명한 것의 담은 차례 번호, 열쇠가 모두 같으면 다시 정렬하지 않고 쓴다)
	/** @private @type { number } */ #sortCount; // 앞의 정렬의 불투명한 것 수. (-1 이면 없음)
	/** @private @type { Array<object> } */ #opaqueScratch; // 담은 차례의 불투명한 것. (프레임마다 다시 쓴다)
	/** @private @type { boolean } */ #isResolved; // 담은 것마다 꼴을 풀었는지. (그리기 앞에 렌더러로 한 번)
	/** @private @type { Array<object> } */ #batchMatrices; // 자동 인스턴싱으로 묶은 행렬. (프레임마다 다시 쓴다)
	/** @private @type { Array<any> } */ #extraPassBatches; // 재질 추가 패스를 그릴 몸 묶음. (담은 것, 행렬 자리, 수, 묶음 자리를 넷씩)
	/** @private @type { Array<number> } */ #lineIds; // 선의 판의 묶은 번호. (#lineMatrices 와 같은 자리)
	/** @private @type { Array<object> } */ #lineMatrices; // 선의 판의 묶은 행렬.
	/** @private @type { Array<object> } */ #opaqueStorage; // 정렬한 불투명한 것을 담는 칸. (프레임마다 다시 쓴다, #opaqueItemList 가 가리킨다)
	/** @private @type { Array<number> } */ #sortIndexList; // 정렬할 차례 번호. (다시 쓴다)
	/** @private @type { Array<object> } */ #casterList; // 그림자를 드리우는 것. (프레임마다 다시 쓴다)
	/** @private @type { Array<object> } */ #staticCasterList; // 구울 드리우개.
	/** @private @type { Array<object> } */ #dynamicCasterList; // 덧그릴 드리우개.
	/** @private @type { Float32Array } */ #lightKey; // 해 그림자의 빛 열쇠. (빛의 보기 투영 행렬 16 과 해상도, 카메라 상대 렌더링인지, 64 비트 빛 이동의 높고 낮은 자리 6, 다시 쓴다)
	/** @private @type { Float32Array } */ #localLightKey; // 점광과 스포트라이트 그림자의 빛 열쇠. (칸 수가 늘 때만 다시 짓는다)
	/** @private @type { Array<object> } */ #lineGroupPool; // 선의 판 묶음 칸. ({ item, lineFlags, indexStart, indexCount, itemIndexList, nextIndex }, 다시 쓴다)
	/** @private @type { number } */ #lineGroupCount; // 지금 쓰는 묶음 칸 수.
	/** @private @type { number } */ #lineBatchSlotCount; // 이 프레임 선의 판에서 지금까지 쓴 묶음 자리 수. (프레임마다 같은 차례로 자리를 준다)
	/** @private @type { number } */ #lineGroupSerial; // 묶음을 비울 때마다 오르는 번호. (모형마다 기억한 첫 묶음이 지금 것인지)
	/** @private @type { Map<Float32Array, number> } */ #lineJointCounts; // 뼈대 행렬 → 선의 판에 그릴 자리의 수. (countLineJoints)
	/** @private @type { WeakMap<object, object> } */ #lineGroupOfMesh; // 모형 → { serial, firstIndex, lastIndex } (모형마다 한 번 짓는다)
	/** @private @type { Array<object> } */ #skinnedOptionsPool; // 스킨 모형의 드로어블을 그릴 꼴. (담은 차례 번호마다 하나, 프레임마다 다시 쓴다)
	/** @private @type { Array<object> } */ #transparentPool; // 비치는 것 덩어리 칸. ({ depthSum, itemList, isDepthPrepassed, group }, 다시 쓴다)
	/** @private @type { Array<object> } */ #transparentList; // 이번 프레임의 덩어리.
	/** @private @type { number } */ #afterPostProcessItemCount; // 후처리 뒤 그리기로 보낸 담은 것 수. (꼴을 풀 때 센다)
	/** @private @type { boolean } */ #hasAfterPostProcessPass; // 단계 afterPostProcess 콜백이 있는지.
	/** @private @type { object | null } */ #afterPostProcessRenderer; // 후처리 뒤 그리기에 쓸 렌더러. (draw 가 넣고, 그린 뒤 null)
	/** @private @type { Matrix4 } */ #afterPostProcessViewMatrix; // 그 프레임의 보기 행렬 사본. (비치는 것의 깊이)
	/** @private @type { Matrix4 } */ #afterPostProcessViewProjectionMatrix; // 그 프레임의 보기 투영 행렬 사본. (씬과 같은 깊이를 내게 같은 행렬)
	/** @private @type { Array<number> | null } */ #afterPostProcessRenderOrigin = null; // 그 프레임의 렌더 원점. (카메라 상대가 아니면 null)
	/** @private @type { Function } */ #afterPostProcessCallback; // 후처리에 넣는 콜백. (한 번 짓는다)
	/** @private @type { Matrix4 | null } */ #depthRimViewMatrix = null; // 깊이 림을 그릴 프레임의 선의 판 보기 행렬. (drawLineIds 가 넣고, 그린 뒤 null)
	/** @private @type { Matrix4 | null } */ #depthRimProjectionMatrix = null; // 그 프레임의 투영 행렬.
	/** @private @type { Array<number> } */ #depthRimLineStrengths = []; // 이번 프레임에 세기를 건 선 번호와 걸기 전 세기를 둘씩. (그린 뒤 되돌린다)
	/** @private @type { Set<number> } */ #lodFadeSet = new System.Set(); // 담은 것의 LOD 교차 페이드 값. (깊이 림과 화면 공간 반사가 짝이 있는지 볼 때)
	/** @private @type { Matrix4 | null } */ #subsurfaceProjectionMatrix = null; // 표면 아래 흐림을 그릴 프레임의 투영 행렬. (drawLineIds 가 넣고, 단계 그리기가 쓴 뒤 null)
	/** @private @type { boolean } */ #isSubsurfaceFound = false; // 담은 것 가운데 표면 아래 흐림을 받는 것이 있는지.
	/** @private @type { Matrix4 | null } */ #screenReflectionViewMatrix = null; // 화면 공간 반사를 그릴 프레임의 선의 판 보기 행렬. (drawLineIds 가 넣고, 그린 뒤 null)
	/** @private @type { Matrix4 | null } */ #screenReflectionProjectionMatrix = null; // 그 프레임의 투영 행렬.
	/** @private @type { boolean } */ #isReflectorFound = false; // 담은 것 가운데 반사하는 것이 있는지. (readReflectors 가 본다)
	/** @private @type { boolean } */ #isReflectorTextureFound = false; // 그 가운데 재질의 텍스처를 따라 반사하는 것이 있는지. (선의 판이 재질 판을 같이 그린다)
	/** @private @type { boolean } */ #isReflectionShareFound = false; // 담은 것 가운데 환경 반사의 몫을 알파에 적는 것이 있는지.
	/** @private @type { object } */ #hairShadow = readHairShadowSettings(null); // 앞머리 그림자 설정. ({ offset, color, strength, softness, resolutionScale, lightDirection, path })
	/** @private @type { boolean } */ #isHairShadowFound = false; // 담은 것 가운데 드리우는 것과 받는 것이 모두 있는지. (꼴을 풀 때 본다)
	/** @private @type { object | null } */ #hairShadowFrame = null; // 이번 프레임에 그릴 앞머리 그림자. (prepareHairShadow 가 넣고, 그린 뒤 null, { path, rect, offset, clipShift })
	/** @private @type { Array<object> } */ #hairCasterList = []; // 머리카락 깊이 판에 그릴 것. (다시 쓴다)

	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		this.#itemList = [];
		this.#itemCount = 0;
		this.#batchMatrixCount = 0;
		this.#extraPassBatchCount = 0;
		this.#lineMatrixCount = 0;
		this.#passList = [];
		this.#outerCasterList = [];
		this.#screenOutline = null;
		this.#postProcess = null;
		this.#opaqueItemList = null;
		this.#sortKeys = new System.Int32Array(0);
		this.#sortOrder = new System.Int32Array(0);
		this.#sortCount = -1;
		this.#opaqueScratch = [];
		this.#isResolved = false;
		this.#batchMatrices = [];
		this.#extraPassBatches = [];
		this.#lineIds = [];
		this.#lineMatrices = [];
		this.#opaqueStorage = [];
		this.#sortIndexList = [];
		this.#casterList = [];
		this.#staticCasterList = [];
		this.#dynamicCasterList = [];
		this.#lightKey = new System.Float32Array(24);
		this.#localLightKey = new System.Float32Array(0);
		this.#lineGroupPool = [];
		this.#lineGroupCount = 0;
		this.#lineGroupSerial = 0;
		this.#lineBatchSlotCount = 0;
		this.#lineGroupOfMesh = new System.WeakMap();
		this.#lineJointCounts = new System.Map();
		this.#skinnedOptionsPool = [];
		this.#transparentPool = [];
		this.#transparentList = [];
		this.#afterPostProcessItemCount = 0;
		this.#hasAfterPostProcessPass = false;
		this.#afterPostProcessRenderer = null;
		this.#afterPostProcessViewMatrix = Matrix4.createIdentity();
		this.#afterPostProcessViewProjectionMatrix = Matrix4.createIdentity();
		this.#afterPostProcessCallback = () => {
			this.drawAfterPostProcessFrame();
		};
	}

	//==============================================================================
	// 담은 것마다 꼴 풀기. (렌더러가 꼴 객체마다 기억한 푼 칸을 쓴다, 담은 뒤 처음 그릴 때 한 번)
	// - 비치는지, 그림자를 드리우는지, 선 번호, 묶음 같은 것을 칸 이름으로 읽지 않고 번호로 읽는다. (렌더러의 readDrawEntry 머리말)
	// - 재질이 정하는 셰이더, 그리기 차례 값, 그림자 드리우기(꼴의 castsShadow, 재질의 getCastsShadow, 셰이더의 ShadowCaster 패스), 선의 판에 그리기(셰이더의 DepthNormals 패스)도 여기서 한 번 푼다.
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @private
	 */
	resolveItems(renderer) {
		if (this.#isResolved) {
			return;
		}
		const itemList = this.#itemList;
		let afterPostProcessItemCount = 0;
		let isHairCasterFound = false;
		let isHairReceiverFound = false;
		let isSubsurfaceFound = false;
		for (let index = 0; index < this.#itemCount; ++index) {
			const item = itemList[index];
			const entry = this.readItemEntry(renderer, item);
			const state = entry.state;
			item.entry = entry;
			item.state = state;
			item.isTransparent = state[DRAW_STATE_IS_TRANSPARENT];
			item.isAfterPostProcess = state[DRAW_STATE_IS_DRAWN_AFTER_POST_PROCESS];
			if (item.isAfterPostProcess) {
				afterPostProcessItemCount += 1;
			}
			// 재질이 정하는 것. (셰이더, 그리기 차례 값, 재질의 ShadowCaster 패스로 그림자를 드리우는지, DepthNormals 패스로 선의 판에 그리는지)
			const material = state[DRAW_STATE_MATERIAL];
			item.shader = readItemShader(renderer, material);
			item.renderQueue = readItemRenderQueue(state[DRAW_STATE_RENDER_QUEUE], material, item.isTransparent, state[DRAW_STATE_ALPHA_CUTOFF] > 0 || state[DRAW_STATE_DISSOLVE_AMOUNT] > 0, state[DRAW_STATE_IS_FAKE_SHADOW]);
			const isShadowPassAvailable = !state[DRAW_STATE_IS_FAKE_SHADOW] && (material === null || material.getCastsShadow()) && item.shader.hasPass(ShaderPass.shadowCaster);
			item.castsShadow = state[DRAW_STATE_CASTS_SHADOW] && isShadowPassAvailable;
			item.castsCharacterShadow = state[DRAW_STATE_CASTS_CHARACTER_SHADOW] && isShadowPassAvailable;
			// 선의 판(깊이와 노멀 판)에 그리는지. (불투명하고 후처리 뒤 그리기가 아니며 셰이더가 DepthNormals 패스를 내는 것, 툰이 아닌 셰이더도 그 패스를 내면 그린다)
			// 가려진 자리만 그리는 깊이 비교를 준 것은 뺀다. (선의 판은 LEQUAL 이라 화면에 없는 자리에 선이 생긴다)
			item.drawsDepthNormals = item.options.isShadowOnly !== true && !item.isTransparent && !item.isAfterPostProcess && item.shader.hasPass(ShaderPass.depthNormals) && !HIDDEN_DEPTH_COMPARE_INDEX_LIST.includes(state[DRAW_STATE_DEPTH_COMPARE]);
			// 표면 아래 흐림을 받는지. (불투명한 몸이고 셰이더가 subsurface 패스를 내는 재질)
			item.isSubsurfaceScattered = !item.isTransparent && !item.isAfterPostProcess && material !== null && item.shader.hasPass(ShaderPass.subsurface) && state[DRAW_STATE_IS_BODY_DRAWN] && material.isSubsurfaceScattered();
			isSubsurfaceFound = isSubsurfaceFound || item.isSubsurfaceScattered;
			// 앞머리 그림자를 드리우는지와 받는지. (불투명하고 후처리 뒤 그리기가 아닌 것만, 받는 것은 몸이 화면에 그려지는 것)
			const isHairShadowDrawable = !item.isTransparent && !item.isAfterPostProcess;
			item.castsHairShadow = item.options.isShadowOnly !== true && state[DRAW_STATE_IS_HAIR_SHADOW_CASTER] && isHairShadowDrawable;
			item.receivesHairShadow = state[DRAW_STATE_RECEIVES_HAIR_SHADOW] && isHairShadowDrawable && state[DRAW_STATE_IS_BODY_DRAWN] && !HIDDEN_DEPTH_COMPARE_INDEX_LIST.includes(state[DRAW_STATE_DEPTH_COMPARE]);
			isHairCasterFound = isHairCasterFound || item.castsHairShadow;
			isHairReceiverFound = isHairReceiverFound || item.receivesHairShadow;
			// 자동 인스턴싱의 열쇠. (보통 모형 하나씩인 불투명한 것만, 감기는 0 이나 1)
			item.materialBlock = null;
			item.mirrorSign = 0;
			if (!item.isTransparent && item.modelMatrix !== null) {
				item.materialBlock = renderer.readEntryMaterialBlock(entry, item.options);
				const isMirrored = state[DRAW_STATE_IS_MIRRORED];
				item.mirrorSign = isMirrored >= 0 ? isMirrored : (isMirroredMesh(item.mesh, item.modelMatrix.getElements()) ? 1 : 0);
			}
			// 알파 시험 그림자 드리우개의 재질 블록. (불투명도와 alphaCutoff 가 그림자 모양을 바꾸니 그림자 캐시가 블록이 바뀐 것을 본다, writeCasterRecord)
			item.alphaTestBlock = null;
			if (!item.isTransparent && (item.castsShadow || item.castsCharacterShadow) && state[DRAW_STATE_ALPHA_CUTOFF] > 0) {
				item.alphaTestBlock = item.materialBlock !== null ? item.materialBlock : renderer.readEntryMaterialBlock(entry, item.options);
			}
		}
		this.#afterPostProcessItemCount = afterPostProcessItemCount;
		this.#isHairShadowFound = isHairCasterFound && isHairReceiverFound;
		this.#isSubsurfaceFound = isSubsurfaceFound;
		this.#isResolved = true;
		this.#opaqueItemList = null;
	}

	//==============================================================================
	// 담은 칸 하나의 기억 칸 읽기. (DrawItem3D 는 바뀜 표시가 있을 때만 다시 푼다, 꼴 객체는 렌더러가 꼴마다 기억한 칸, 처음 보는 꼴 객체는 담은 칸이 쥔 칸)
	// - 게임이 프레임마다 새로 짓는 꼴 객체는 꼴 객체마다 기억하지 않는다. 담은 칸이 쥔 기억 칸의 얕은 사본과 견주어 값이 같으면 그대로 쓴다. (할당 없음)
	// - 같은 꼴 객체가 같은 칸에 다시 오면 (게임이 지어 둔 꼴을 다시 쓰면) 렌더러가 꼴 객체마다 기억하게 한다. (맡긴 판에서 한 번만 견준다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } item - 담은 칸.
	 * @returns { object } 기억 칸.
	 * @private
	 */
	readItemEntry(renderer, item) {
		const options = item.options;
		if (item.drawItem !== null) {
			return item.drawItem.readDrawEntry(renderer);
		}
		const entry = renderer.findDrawEntry(options);
		if (entry !== null) {
			return entry;
		}
		const heldEntry = item.heldRenderer === renderer ? item.heldEntry : null;
		if (heldEntry !== null && heldEntry.options === options) {
			heldEntry.options = null;
			return renderer.readDrawEntry(options);
		}
		item.heldEntry = renderer.writeHeldDrawEntry(heldEntry, options, false);
		item.heldRenderer = renderer;
		return item.heldEntry;
	}

	//==============================================================================
	// 담을 칸 하나 꺼내기. (풀에서 다시 쓴다, 담은 것 목록에 넣는다)
	//==============================================================================
	/**
	 * @param { object } mesh - 모형.
	 * @param { Matrix4 | null } modelMatrix - 모형 행렬. (인스턴스면 null)
	 * @param { Array<object> | null } instances - 인스턴스 배열.
	 * @param { object | null } instanceBuffer - 인스턴스 버퍼.
	 * @param { number } instanceCount - 인스턴스 버퍼의 그릴 수.
	 * @param { object } options - 그리기 꼴.
	 * @returns { object } 담은 칸. (depthPosition 을 채운다)
	 * @private
	 */
	pushItem(mesh, modelMatrix, instances, instanceBuffer, instanceCount, options) {
		const itemList = this.#itemList;
		const itemCount = this.#itemCount;
		let item = itemList[itemCount];
		if (item === undefined) {
			item = { mesh: null, modelMatrix: null, instances: null, instanceBuffer: null, instanceCount: 0, options: null, drawItem: null, entry: null, heldEntry: null, heldRenderer: null, state: null, isTransparent: false, isAfterPostProcess: false, shader: null, renderQueue: 0, castsShadow: false, castsCharacterShadow: false, drawsDepthNormals: false, castsHairShadow: false, receivesHairShadow: false, isHairDepthDrawn: false, reflector: null, isReflectionShare: false, isSubsurfaceScattered: false, isSubsurfaceDrawn: false, materialBlock: null, alphaTestBlock: null, mirrorSign: 0, isStaticCaster: false, depthPosition: { x: 0, y: 0, z: 0 }, depth: 0 };
			itemList.push(item);
		}
		item.mesh = mesh;
		item.modelMatrix = modelMatrix;
		item.instances = instances;
		item.instanceBuffer = instanceBuffer;
		item.instanceCount = instanceCount;
		item.options = options;
		item.drawItem = null;
		item.entry = null;
		item.state = null;
		item.isTransparent = false;
		item.isAfterPostProcess = false;
		item.reflector = null;
		item.isReflectionShare = false;
		item.depth = 0;
		this.#opaqueItemList = null;
		this.#isResolved = false;
		this.#itemCount = itemCount + 1;
		return item;
	}

	//==============================================================================
	// 담은 것이 그릴 때 쓸 프로그램 변형 읽기. (렌더러의 prewarmDrawQueue 가 부른다, 그리지 않는다)
	// - 같은 변형은 한 번만 담는다. (머티리얼, 인스턴스 꼴, 몸 기능 비트, 모프가 같은 것)
	// - 모프 타깃이 있는 모형은 지금 가중치와 상관없이 모프를 넣은 변형과 뺀 변형을 둘 다 담는다. (가중치가 장면 중간에 0 에서 바뀌거나 0 으로 돌아가도 프로그램을 짓지 않게, readActiveMorphWeights)
	//   몸을 그리지 않는 것(바깥선 껍데기나 그림자만)도 모프를 넣은 프로그램 칸(몸, 바깥선, 그림자 깊이)을 짓게 isMorphed 로 가른다.
	// - dissolveMode 를 준 것은 지금 진행과 상관없이 디졸브를 넣은 변형과 뺀 변형을 둘 다 담는다. (진행이 0 에서 오르거나 0 으로 돌아가는 프레임에 프로그램을 짓지 않게)
	// - 선의 판(화면 공간 바깥선이나 모서리 어둠의 미리 그리기)에 그려질 불투명한 것이 모프 타깃, 디졸브, 양면 재질, 알파 시험을 쓰면 그 선의 판 주인과 변형 번호를 lineProgramList 에 담는다. (그 갈래를 넣은 선의 판 프로그램을 미리 짓는다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { boolean } [isDissolvePaired] - dissolveMode 를 주지 않은 것도 디졸브를 넣은 변형을 담을지. (기본 false, prewarmDrawQueue 의 dissolve)
	 * @returns { object } { isAmbientOcclusion, isAmbientOcclusionColored, requests, meshItemList, lineProgramList, fakeShadowRequestList } (fakeShadowRequestList 는 가짜 그림자와 앞머리 그림자 프로그램 요청, requests 는 { material, instanceLayout, featureMask, lightFeatureMask, isPointLightListed (물체마다의 점광 번호 목록을 도는 몸), isBodyDrawn, isMorphed, isLodFaded, isShadowAlphaTested, isShadowDissolved, outlineFeatureMask } 의 배열, isShadowDissolved 는 디졸브 그림자 깊이를 쓰는지, outlineFeatureMask 는 바깥선 낱말(0 이면 기본 바깥선이나 바깥선 없음), isLodFaded 는 꼴의 lodFade 가 1 보다 작아 LOD 교차 페이드 디더 칸을 쓰는지, isShadowAlphaTested 는 alphaCutoff 를 준 그림자 드리우개라 알파 시험 그림자 깊이를 쓰는지, isAmbientOcclusion 은 이 줄이 모서리 어둠을 켠 것, isAmbientOcclusionColored 는 거기에 색이나 다중 반사를 건 것, lineProgramList 는 지을 선의 판 { lineSource (ScreenOutline), variantIndex (모프, 디졸브, 양면, 알파 시험 비트의 합) } 의 배열)
	 * @private
	 */
	readProgramRequests(renderer, isDissolvePaired = false) {
		renderer.beginTrustedOptions();
		try {
			this.resolveItems(renderer);
			this.readReflectors();
			const requests = [];
			const keySet = new System.Set();
			const itemList = this.#itemList;
			const meshItemList = [];
			const lineProgramList = [];
			const fakeShadowRequestList = [];
			const postProcess = this.#postProcess;
			const isAmbientOcclusion = postProcess !== null && postProcess.isAmbientOcclusionEnabled();
			const isAmbientOcclusionColored = isAmbientOcclusion && isAmbientOcclusionColorUsed(postProcess.getAmbientOcclusionColor(), postProcess.isAmbientOcclusionMultiBounce());
			// 앞머리 그림자의 길. (맡긴 후처리가 있으면 그 판에 스텐실이 있는지로 가른다, 그리지 않으면 null)
			const hairShadowPath = this.isHairShadowDrawn() ? this.readHairShadowPath(postProcess !== null ? postProcess.getUseStencil() : WebGLStateCache.attach(renderer.getWebGL2RenderingContext()).hasStencilAttachment()) : null;
			const addLineProgram = (variantIndex) => {
				if (variantIndex !== 0 && !lineProgramList.some((lineProgram) => lineProgram.variantIndex === variantIndex)) {
					lineProgramList.push({ lineSource: this.readLineSource(), variantIndex: variantIndex });
				}
			};
			for (let index = 0; index < this.#itemCount; ++index) {
				const item = itemList[index];
				const state = item.state;
				const material = state[DRAW_STATE_MATERIAL];
				const instanceLayout = item.instanceBuffer !== null ? item.instanceBuffer.layout : null;
				const lightSet = state[DRAW_STATE_LIGHT_SET] !== null ? state[DRAW_STATE_LIGHT_SET] : renderer.getLightSet();
				const isBodyDrawn = state[DRAW_STATE_IS_BODY_DRAWN];
				item.isHairDepthDrawn = item.castsHairShadow && hairShadowPath === FrontHairShadowPath.screenSpace;
				const isShadowCaster = !item.isTransparent && !item.isAfterPostProcess && (item.castsShadow || item.castsCharacterShadow || item.isHairDepthDrawn);
				const isShadowAlphaTested = isShadowCaster && state[DRAW_STATE_ALPHA_CUTOFF] > 0; // 알파 시험 그림자 깊이를 쓰는 드리우개. (drawShadowCasters 가 고르는 것과 같은 조건)
				const mesh = item.mesh;
				const hasMorphTargets = mesh.morph !== undefined && mesh.morph !== null; // 모프 타깃 텍스처가 없으면 가중치와 상관없이 모프 없이 그린다. (readActiveMorphWeights)
				const isLodFaded = state[DRAW_STATE_LOD_FADE] < 1;
				// 셰이더를 든 재질(LitMaterial, UnlitMaterial)은 렌더러가 담은 것에서 요청을 짓는다. (툰 몸 갈래와 상관없다)
				const isMeshMaterial = material !== null && material.getShader() !== null;
				item.isSubsurfaceDrawn = item.isSubsurfaceScattered && this.#postProcess !== null && this.#postProcess.isSubsurfaceScatteringEnabled();
				// 디졸브를 넣은 것과 뺀 것. (dissolveMode 를 준 것이나 짝을 지으라고 한 때만 둘, 아니면 뺀 것 하나)
				const dissolveStateCount = (isDissolvePaired && isDissolvableMaterial(material)) || state[DRAW_STATE_DISSOLVE_MODE] !== 0 ? 2 : 1;
				// 가짜 그림자와 앞머리 그림자의 프로그램. (모프 타깃이 있으면 넣은 것과 뺀 것, 디졸브도 켤 수 있으면 둘 다)
				const addFakeShadowRequests = (pass) => {
					const shadowVariant = readFakeShadowVariant(state) & ~DEPTH_VARIANT_DISSOLVE;
					for (const isMorphed of hasMorphTargets ? [false, true] : [false]) {
						for (const dissolveVariant of dissolveStateCount === 2 ? [0, DEPTH_VARIANT_DISSOLVE] : [0]) {
							fakeShadowRequestList.push({ material: material, instanceLayout: instanceLayout, isMorphed: isMorphed, isLodFaded: isLodFaded, shadowVariant: shadowVariant | dissolveVariant, pass: pass, hasVertexColor: mesh.hasVertexColor === true });
						}
					}
				};
				if (state[DRAW_STATE_IS_FAKE_SHADOW]) {
					addFakeShadowRequests(ShaderPass.fakeShadow);
					continue;
				}
				if (hairShadowPath === FrontHairShadowPath.mesh && (item.castsHairShadow || item.receivesHairShadow)) {
					addFakeShadowRequests(ShaderPass.fakeShadow);
				}
				else if (hairShadowPath === FrontHairShadowPath.screenSpace && item.receivesHairShadow) {
					addFakeShadowRequests(ShaderPass.hairShadow);
				}
				for (let dissolveState = 0; dissolveState < dissolveStateCount && isMeshMaterial; ++dissolveState) {
					meshItemList.push({ item: item, isDissolved: dissolveState === 1 });
				}
				const hasOutline = state[DRAW_STATE_HAS_OUTLINE] && mesh.outlineVertexArray !== null;
				for (let variantState = 0; variantState < 2 * dissolveStateCount && !isMeshMaterial; ++variantState) {
					const isMorphed = variantState % 2 === 1;
					const isDissolved = variantState >= 2;
					if (isMorphed && !hasMorphTargets) {
						continue;
					}
					const isShadowDissolved = isDissolved && isShadowCaster;
					const variantMasks = renderer.applyDissolveFeatureBits(isBodyDrawn ? renderer.readFeatureMask(state, isMorphed, renderer.isShadowEnabled()) : -1, renderer.readOutlineFeatureMask(state, mesh), isDissolved, hasOutline);
					const featureMask = variantMasks.featureMask;
					const outlineFeatureMask = variantMasks.outlineFeatureMask;
					const lightFeatureMask = isBodyDrawn ? renderer.readShadowFeatureMask(featureMask, renderer.readLightFeatureMask(lightSet, instanceLayout === null ? lightSet.getLightEnvironment().readLightmap(item.options.lightmapIndex) : null, isAmbientOcclusionColored || renderer.isAmbientOcclusionColored()), renderer.isShadowEnabled()) : 0;
					const isPointLightListed = isBodyDrawn && renderer.isPointLightListedDraw(lightSet, lightFeatureMask);
					const key = `${material !== null ? material.getId() : 0}/${instanceLayout !== null ? instanceLayout.getId() : 0}/${featureMask}/${lightFeatureMask}/${isMorphed ? 1 : 0}/${isShadowAlphaTested ? 1 : 0}/${isShadowDissolved ? 1 : 0}/${outlineFeatureMask}/${isLodFaded ? 1 : 0}/${isPointLightListed ? 1 : 0}`;
					if (keySet.has(key)) {
						continue;
					}
					keySet.add(key);
					requests.push({ material: material, instanceLayout: instanceLayout, featureMask: featureMask, lightFeatureMask: lightFeatureMask, isPointLightListed: isPointLightListed, isBodyDrawn: isBodyDrawn, isMorphed: isMorphed, isLodFaded: isLodFaded, isShadowAlphaTested: isShadowAlphaTested, isShadowDissolved: isShadowDissolved, outlineFeatureMask: outlineFeatureMask });
				}
				// 선의 판 주인은 갈래를 쓰는 것(모프 모형, 디졸브, 양면 재질, 알파 시험)을 만났을 때만 읽는다. (모서리 어둠의 미리 그리기는 처음 읽을 때 지어지니 모두 없는 장면은 예전 그대로)
				if (item.drawsDepthNormals && (instanceLayout === null || instanceLayout.getMatrixChunk() === "")) {
					const surfaceVariant = readLineSurfaceVariant(item.options, this.#isReflectorTextureFound);
					for (const morphVariant of hasMorphTargets ? [0, LINE_VARIANT_MORPH] : [0]) {
						for (const dissolveVariant of dissolveStateCount === 2 ? [0, LINE_VARIANT_DISSOLVE] : [0]) {
							addLineProgram(surfaceVariant | morphVariant | dissolveVariant);
						}
					}
				}
			}
			return { isAmbientOcclusion: isAmbientOcclusion, isAmbientOcclusionColored: isAmbientOcclusionColored, requests: requests, meshItemList: meshItemList, lineProgramList: lineProgramList.filter((lineProgram) => lineProgram.lineSource !== null), fakeShadowRequestList: fakeShadowRequestList };
		}
		finally {
			renderer.endTrustedOptions();
		}
	}

	//==============================================================================
	// 비우기. (프레임마다 담기 전에, 단계 콜백과 줄 밖 드리우개도 비운다, 화면 공간 바깥선은 그대로)
	//==============================================================================
	clear() {
		const itemList = this.#itemList;
		for (let index = 0; index < this.#itemCount; ++index) {
			const item = itemList[index];
			item.mesh = null;
			item.modelMatrix = null;
			item.instances = null;
			item.instanceBuffer = null;
			item.options = null;
			item.drawItem = null;
			item.entry = null;
			item.state = null;
			item.materialBlock = null;
			item.alphaTestBlock = null;
		}
		this.#itemCount = 0;
		this.#passList.length = 0;
		this.#outerCasterList.length = 0;
		this.#opaqueItemList = null;
		this.#afterPostProcessItemCount = 0;
		this.#hasAfterPostProcessPass = false;
	}

	//==============================================================================
	// 담은 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 담은 모형과 인스턴스 묶음 수.
	 */
	getItemCount() {
		return this.#itemCount;
	}

	//==============================================================================
	// 화면 공간 바깥선 맡기기. (draw 가 선의 판을 그리고 바깥선 껍데기 뒤에 섞는다, null 이면 맡기지 않음)
	//==============================================================================
	/**
	 * @param { object | null } screenOutline - ScreenOutline 이나 null.
	 * @example <caption>그리기 줄에 화면 공간 바깥선 맡기기</caption>
	 * import { DrawQueue3D, ScreenOutline } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const queue = new DrawQueue3D();
	 * const outline = new ScreenOutline(webGL2RenderingContext);
	 * outline.setWidth(2.5);
	 * queue.setScreenOutline(outline);
	 */
	setScreenOutline(screenOutline) {
		this.#screenOutline = screenOutline;
	}

	//==============================================================================
	// 맡긴 화면 공간 바깥선 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { object | null } ScreenOutline 이나 null.
	 */
	getScreenOutline() {
		return this.#screenOutline;
	}

	//==============================================================================
	// 툰 후처리 맡기기. (모서리 어둠을 켰으면 draw 가 선의 판 뒤, 몸 앞에 셈해 렌더러에 걸고 endFrame 뒤에 푼다, 깊이 림과 화면 공간 반사를 켰으면 불투명한 것 뒤, 바깥선 앞에 그린다, null 이면 맡기지 않음)
	// - 화면 공간 바깥선이 있으면 그 선의 판을, 없으면 후처리의 미리 그리기(getAmbientOcclusionPrepass)로 노멀과 깊이만 그린다.
	//==============================================================================
	/**
	 * @param { object | null } postProcess - PostProcessStack 나 null.
	 * @example <caption>바깥선과 모서리 어둠을 함께</caption>
	 * import { DrawQueue3D, ScreenOutline, PostProcessStack } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 640, 360, { depthBits: 24 });
	 * postProcess.setAmbientOcclusion(true, 0.5, 0.5, 0.5);
	 * const queue = new DrawQueue3D();
	 * queue.setScreenOutline(new ScreenOutline(webGL2RenderingContext));
	 * queue.setPostProcess(postProcess);
	 * @example <caption>표시만 후처리 뒤 자리로 보내 톤매핑 없이 늘 위에 그리기</caption>
	 * import { ToonRenderer, DrawQueue3D, DrawStage3D, PostProcessStack, MeshBuilder, createBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false });
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height, { sampleCount: 4 });
	 * postProcess.setExposure(1.4);
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const boxBuilder = new MeshBuilder();
	 * boxBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#80a0c0", { hasOutline: false });
	 * const boxMesh = renderer.createMesh(boxBuilder.readArrays());
	 * const markerBuilder = new MeshBuilder();
	 * markerBuilder.addPart(createSphereGeometry(0.15, 16, 12), Matrix4.createIdentity(), "#ffcc00", { hasOutline: false });
	 * const markerMesh = renderer.createMesh(markerBuilder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const queue = new DrawQueue3D();
	 * queue.setPostProcess(postProcess);
	 * queue.addMesh(boxMesh, Matrix4.createIdentity());
	 * queue.addMesh(markerMesh, Matrix4.createTranslation(0, 0, -0.8), { isDrawnAfterPostProcess: true });
	 * queue.addPass(DrawStage3D.afterPostProcess, (passRenderer, passContext) => {
	 * 	passContext.clear(passContext.DEPTH_BUFFER_BIT);
	 * });
	 * postProcess.begin([0.1, 0.12, 0.16]);
	 * queue.draw(renderer, camera);
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 */
	setPostProcess(postProcess) {
		this.#postProcess = postProcess;
	}

	//==============================================================================
	// 맡긴 툰 후처리 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { object | null } PostProcessStack 나 null.
	 */
	getPostProcess() {
		return this.#postProcess;
	}

	//==============================================================================
	// 앞머리 그림자 설정. (머리카락이 얼굴에 드리우는 또렷한 그림자, 그리기 꼴로 표시한 것에만 그린다)
	// - 머리카락에 isHairShadowCaster: true, 얼굴에 receivesHairShadow: true 를 주면 처음 값으로 그린다. 이 함수는 값을 바꿀 때만 부른다. 드리우는 것과 받는 것이 한 줄에 다 있어야 그린다.
	// - 머리카락 실루엣을 화면에서 해가 나아가는 쪽으로 offset 픽셀 밀어, 그 자리에서 머리카락이 얼굴보다 앞이면 얼굴에 color 를 곱한다. 카메라와의 거리와 상관없이 화면에서 같은 거리라, 얼굴이 작게 보이는 먼 장면은 offset 을 줄인다.
	//   해가 시선과 나란하면 화면에서 쪽이 없어 그림자가 머리카락에 가려진다. 해는 그리는 렌더러의 해고, lightDirection 을 주면 그것이다.
	// - 길은 둘이고, path 를 주지 않으면 품질 항목 frontHairShadowPath 를 따른다. (낮음과 보통은 mesh, 높음부터 screenSpace, 엔진이 없으면 mesh)
	//   screenSpace: 머리카락만 화면 보기로 깊이 판에 그리고, 얼굴을 한 번 더 덮어 그리며 그 판을 다섯 번 견준다. 가장자리가 softness 픽셀 부드럽다. 비용은 머리카락의 깊이와 얼굴을 한 번씩 더 그리는 것과 깊이 판 하나다.
	//   mesh: 얼굴의 보이는 화소를 스텐실에 적고, 머리카락 모형을 화면에서 밀어 그 화소에만 곱한다. 가장자리가 또렷하고(softness 와 resolutionScale 을 쓰지 않는다) 깊이 판이 없다. 얼굴과 머리카락을 한 번씩 더 그린다.
	//   자리와 색은 두 길이 같다. 가짜 그림자(isFakeShadow)는 월드 거리로 밀고 스텐실을 게임이 정하는 것이고, 이것은 화면 거리로 밀고 그리기 줄이 다 한다.
	// - mesh 길은 판의 스텐실 맨 위 비트(128)를 쓰고 그린 뒤 0 으로 비운다. 게임의 스텐실은 아래 일곱 비트를 쓴다. 판에 스텐실이 없거나 2D 스텐실 자르기 안이면 screenSpace 로 그린다.
	// - 불투명한 몸을 다 그린 뒤, 단계 afterOpaque 와 하늘과 화면 공간 반사와 바깥선 앞에 그린다. 비치는 것과 후처리 뒤 그리기는 드리우지도 받지도 않는다. 받는 것이 드리우기도 하면 제 몸에도 진다.
	// - 스킨 모형은 addSkinnedModel 의 드로어블마다의 꼴로 표시한다. 뼈대, 모프, 디졸브, alphaCutoff, lodFade 는 몸과 같이 걸리고, 받는 그리기의 스텐실 견주기도 따른다. (견주고 바꾸는 스텐실은 견주지 않는다)
	// - 프로브가 찍는 보기에는 그리지 않는다. 표시한 것이 없으면 화면과 비용이 그대로다.
	//==============================================================================
	/**
	 * @param { object | null } options - 앞머리 그림자. (null 이면 모두 처음 값, 빠진 칸도 처음 값)
	 * @param { number } [options.offset] - 화면에서 미는 거리. (출력 픽셀, 기본 8, 후처리의 setResolutionScale 을 따라 준다)
	 * @param { Array<number> } [options.color] - [r, g, b] 얼굴에 곱할 색. (sRGB, 기본 [0.8, 0.7, 0.75])
	 * @param { number } [options.strength] - 색을 섞는 몫 0 ~ 1. (기본 1, 0 이면 그리지 않음)
	 * @param { number } [options.softness] - 화면 공간 길의 탭이 퍼지는 거리. (출력 픽셀, 기본 2, 0 이면 또렷하다)
	 * @param { number } [options.resolutionScale] - 머리카락 깊이 판의 해상도 배율. (0.25 ~ 1, 그리는 영역에 대한 몫, 기본 1)
	 * @param { Array<number> | null } [options.lightDirection] - [x, y, z] 빛이 비추는 방향. (월드, 기본 null 이면 그리는 렌더러의 해)
	 * @param { string | null } [options.path] - FrontHairShadowPath. (기본 null 이면 품질 항목을 따른다)
	 * @example <caption>앞머리가 얼굴에 드리우는 그림자</caption>
	 * import { ToonRenderer, DrawQueue3D, FrontHairShadowPath, MeshBuilder, createBoxGeometry, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const createPart = (geometry, color) => {
	 * 	const builder = new MeshBuilder();
	 * 	builder.addPart(geometry, Matrix4.createIdentity(), color);
	 * 	return renderer.createMesh(builder.readArrays());
	 * };
	 * const faceMesh = createPart(createSphereGeometry(1, 32, 20), "#f0c8a0");
	 * const hairMesh = createPart(createBoxGeometry(1.6, 0.6, 0.1), "#a06030");
	 * renderer.setSunDirection([0.3, -1, -0.4]);
	 * const queue = new DrawQueue3D();
	 * queue.setHairShadow({ offset: 12, color: [0.85, 0.65, 0.65], path: FrontHairShadowPath.screenSpace });
	 * queue.addMesh(faceMesh, Matrix4.createIdentity(), { receivesHairShadow: true });
	 * queue.addMesh(hairMesh, Matrix4.createTranslation(0, 0.6, 1.1), { isHairShadowCaster: true });
	 * queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 2, 0.1, 20));
	 * if (queue.getHairShadow().offset !== 12 || queue.getHairShadow().softness !== 2) {
	 * 	throw new Error("hair shadow settings are wrong");
	 * }
	 */
	setHairShadow(options) {
		this.#hairShadow = readHairShadowSettings(options);
	}

	//==============================================================================
	// 앞머리 그림자 설정 반환.
	//==============================================================================
	/**
	 * @returns { object } { offset, color, strength, softness, resolutionScale, lightDirection, path } (새 객체, 다듬은 값)
	 */
	getHairShadow() {
		const hairShadow = this.#hairShadow;
		return System.Object.assign({}, hairShadow, { color: hairShadow.color.slice(), lightDirection: hairShadow.lightDirection !== null ? hairShadow.lightDirection.slice() : null });
	}

	//==============================================================================
	// 앞머리 그림자를 그릴 줄인지. (드리우는 것과 받는 것이 다 있고 세기가 0 보다 클 때, 꼴을 푼 뒤에)
	//==============================================================================
	/**
	 * @returns { boolean } 그리면 true.
	 * @private
	 */
	isHairShadowDrawn() {
		return this.#isHairShadowFound && this.#hairShadow.strength > 0;
	}

	//==============================================================================
	// 앞머리 그림자의 길 고르기. (게임이 정한 길, 아니면 품질 항목, 엔진이 없으면 메시, 메시 길을 쓸 수 없는 판이면 화면 공간)
	//==============================================================================
	/**
	 * @param { boolean } isStencilUsable - 그리는 판에 스텐실을 쓸 수 있는지.
	 * @returns { string } FrontHairShadowPath.
	 * @private
	 */
	readHairShadowPath(isStencilUsable) {
		const qualitySettings = readEngineQualitySettings();
		const qualityPath = qualitySettings !== null ? qualitySettings.getValue(QualityItem.frontHairShadowPath) : FrontHairShadowPath.mesh;
		const path = this.#hairShadow.path !== null ? this.#hairShadow.path : qualityPath;
		return path === FrontHairShadowPath.mesh && !isStencilUsable ? FrontHairShadowPath.screenSpace : path;
	}

	//==============================================================================
	// 앞머리 그림자 그리기 준비. (길과 미는 거리를 정하고, 화면 공간 길이면 머리카락 깊이 판을 그린다, 렌더러의 프레임을 열기 앞에)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Matrix4 } viewMatrix - 이어질 프레임의 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 투영 행렬.
	 * @param { Array<number> | null } [renderOrigin=null] - 카메라 상대 렌더링의 렌더 원점. (보기 행렬이 이 점을 뺀 것일 때)
	 * @private
	 */
	prepareHairShadow(renderer, viewMatrix, projectionMatrix, renderOrigin = null) {
		this.#hairShadowFrame = null;
		this.resolveItems(renderer);
		if (!this.isHairShadowDrawn()) {
			return;
		}
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		const hairShadow = this.#hairShadow;
		const isStencilUsable = WebGLStateCache.attach(webGL2RenderingContext).hasStencilAttachment() && !webGL2RenderingContext.isEnabled(webGL2RenderingContext.STENCIL_TEST);
		const path = this.readHairShadowPath(isStencilUsable);
		// 거리는 출력 픽셀이라 후처리의 해상도 배율을 곱한다. (깊이 림의 폭과 같다)
		const pixelScale = this.#postProcess !== null ? this.#postProcess.getResolutionScale() : 1;
		const lightDirection = hairShadow.lightDirection !== null ? hairShadow.lightDirection : renderer.getLightSet().getLightEnvironment().getSunDirection();
		const offset = readHairShadowShift(viewMatrix.getElements(), lightDirection, hairShadow.offset * pixelScale);
		const viewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		const screenRect = renderer.getScreenRect();
		const rectX = screenRect !== null ? viewport[0] + screenRect.x : viewport[0];
		const rectY = screenRect !== null ? viewport[1] + viewport[3] - screenRect.y - screenRect.height : viewport[1];
		const rectWidth = System.Math.max(1, screenRect !== null ? screenRect.width : viewport[2]);
		const rectHeight = System.Math.max(1, screenRect !== null ? screenRect.height : viewport[3]);
		if (path === FrontHairShadowPath.screenSpace) {
			const casterList = this.#hairCasterList;
			let casterCount = 0;
			for (const item of this.readOpaqueItemList()) {
				if (item.castsHairShadow) {
					casterList[casterCount] = item;
					casterCount += 1;
				}
			}
			setListLength(casterList, casterCount);
			const depthTarget = renderer.readHairShadowTarget();
			depthTarget.resize(System.Math.max(1, System.Math.ceil(rectWidth * hairShadow.resolutionScale)), System.Math.max(1, System.Math.ceil(rectHeight * hairShadow.resolutionScale)));
			const viewProjectionMatrix = projectionMatrix.clone();
			viewProjectionMatrix.multiply(viewMatrix);
			const isScissorEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
			renderer.beginViewDepthPass(depthTarget, viewProjectionMatrix, renderOrigin);
			this.drawCasterList(renderer, casterList);
			renderer.endShadowPass();
			if (isScissorEnabled) {
				webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
			}
		}
		this.#hairShadowFrame = {
			path: path,
			color: hairShadow.color.map((value) => 1 + (value - 1) * hairShadow.strength),
			rect: [rectX, rectY, 1 / rectWidth, 1 / rectHeight],
			offset: offset,
			softness: hairShadow.softness * pixelScale,
			clipShift: [2 * offset[0] / System.Math.max(1, viewport[2]), 2 * offset[1] / System.Math.max(1, viewport[3])],
		};
	}

	//==============================================================================
	// 앞머리 그림자 그리기. (불투명한 몸 뒤, prepareHairShadow 가 준비한 프레임만)
	// - 화면 공간 길은 받는 것을 한 번 더 그려 덮는다. 메시 길은 받는 것의 보이는 화소에 스텐실의 맨 위 비트를 적고, 드리우는 것을 화면에서 밀어 그 화소에만 곱한 뒤, 남은 비트를 비운다.
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @private
	 */
	drawHairShadow(renderer) {
		const frame = this.#hairShadowFrame;
		if (frame === null) {
			return;
		}
		this.#hairShadowFrame = null;
		const drawParts = (kind, isDrawn) => {
			renderer.beginHairShadowDraws({ kind: kind, color: frame.color, rect: frame.rect, offset: frame.offset, softness: frame.softness, clipShift: frame.clipShift });
			for (const item of this.readOpaqueItemList()) {
				if (isDrawn(item)) {
					this.drawItem(renderer, item, item.options);
				}
			}
			renderer.endHairShadowDraws();
		};
		const isReceiver = (item) => item.receivesHairShadow;
		if (frame.path === FrontHairShadowPath.screenSpace) {
			drawParts(HAIR_SHADOW_DRAW_COVER, isReceiver);
		}
		else {
			const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
			drawParts(HAIR_SHADOW_DRAW_MARK, isReceiver);
			drawParts(HAIR_SHADOW_DRAW_CAST, (item) => item.castsHairShadow);
			const clearValue = webGL2RenderingContext.getParameter(webGL2RenderingContext.STENCIL_CLEAR_VALUE);
			webGL2RenderingContext.stencilMask(HAIR_SHADOW_STENCIL_BIT);
			webGL2RenderingContext.clearStencil(0);
			webGL2RenderingContext.clear(webGL2RenderingContext.STENCIL_BUFFER_BIT);
			webGL2RenderingContext.clearStencil(clearValue);
			webGL2RenderingContext.stencilMask(255);
		}
		renderer.applyFrameState();
	}

	//==============================================================================
	// 노멀과 깊이를 그릴 선의 판 주인. (화면 공간 바깥선, 없고 모서리 어둠이나 깊이 림이나 반사하는 것이 있는 화면 공간 반사를 켰으면 후처리의 미리 그리기, 모두 아니면 null)
	//==============================================================================
	/**
	 * @returns { object | null } ScreenOutline 이나 null.
	 * @private
	 */
	readLineSource() {
		if (this.#screenOutline !== null) {
			return this.#screenOutline;
		}
		const postProcess = this.#postProcess;
		return postProcess !== null && (postProcess.isAmbientOcclusionEnabled() || postProcess.isDepthRimEnabled() || this.isScreenReflectionDrawn()) ? postProcess.getAmbientOcclusionPrepass() : null;
	}

	//==============================================================================
	// 모서리 어둠 셈하고 렌더러에 걸기. (켜지 않았으면 아무것도 하지 않고 false)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Matrix4 } viewMatrix - 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 투영 행렬.
	 * @param { Array<number> | null } [renderOrigin=null] - 카메라 상대 렌더링의 렌더 원점. [x, y, z] (보기 행렬이 이 점을 뺀 것일 때, 캡슐 가림이 월드 자리를 되찾는 데 쓴다)
	 * @returns { boolean } 렌더러에 걸었으면 true. (endFrame 뒤에 풀어야 한다)
	 * @private
	 */
	drawAmbientOcclusion(renderer, viewMatrix, projectionMatrix, renderOrigin = null) {
		const postProcess = this.#postProcess;
		if (postProcess === null || !postProcess.isAmbientOcclusionEnabled()) {
			return false;
		}
		const lineSource = this.readLineSource();
		const texture = postProcess.drawAmbientOcclusion(lineSource.getLineTarget(), viewMatrix, projectionMatrix, renderOrigin);
		if (texture === null) {
			return false;
		}
		renderer.setAmbientOcclusionTexture(texture, postProcess.getAmbientOcclusionDirectLightingStrength());
		renderer.setAmbientOcclusionColor(postProcess.getAmbientOcclusionColor(), postProcess.isAmbientOcclusionMultiBounce());
		return true;
	}

	//==============================================================================
	// 단계 콜백 담기. (DrawStage3D 의 자리에서 callback(renderer, webGL2RenderingContext) 를 부른다, 담은 차례로)
	//==============================================================================
	/**
	 * @param { string } stage - DrawStage3D.
	 * @param { Function } callback - (renderer, webGL2RenderingContext) 를 받는다. 부른 뒤 렌더러가 프레임의 그리기 상태를 다시 건다.
	 */
	addPass(stage, callback) {
		this.#passList.push({ stage: stage, callback: callback });
		if (stage === DrawStage3D.afterPostProcess) {
			this.#hasAfterPostProcessPass = true;
		}
	}

	//==============================================================================
	// 줄 밖 드리우개 담기. (이 줄에 담지 않는 모형을 drawShadows, drawLocalShadows 의 판에 같이 드리운다, SkinnedModelRenderer.drawDepth 처럼 자기 셰이더로 깊이를 그리는 것)
	// - 줄의 드리우개를 그린 뒤 그 판에 이어 그린다. 판마다(해의 장면 칸, 캐릭터 칸, 점광 아틀라스의 칸마다) 콜백을 한 번 부른다.
	// - 바뀔 때만 그리는 판(ShadowUpdateMode.onChange)에서도 프레임마다 부른다. (줄은 콜백이 무엇을 그리는지 모르니 늘 움직이는 것으로 본다, 구워 둔 드리우개는 다시 그리지 않고 그 위에 덧그린다)
	// - 콜백은 깊이 시험과 쓰기가 켜지고 섞기와 면 가리기가 꺼진 상태로 받는다. 부른 뒤 렌더러가 그림자 패스의 상태를 다시 건다.
	//==============================================================================
	/**
	 * @param { Function } callback - (renderer, webGL2RenderingContext, lightViewProjectionElements) 를 받는다. (행렬은 그 칸의 빛 보기와 투영, 카메라 상대 렌더링이면 renderer.getRenderOrigin() 을 뺀 점을 받는 것)
	 * @param { object } [options] - { castsShadow (기본 true, 해의 장면 칸과 점광 아틀라스에 드리움), castsCharacterShadow (기본 false, 캐릭터 그림자 칸에 드리움) }
	 * @example <caption>툰 땅과 스킨 PBR 캐릭터가 같은 그림자 판에 드리우기</caption>
	 * import { ToonRenderer, DrawQueue3D, DrawStage3D, MeshBuilder, createBoxGeometry, ShadowMap, SkinnedModel, SkinnedModelRenderer, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", skinnedModelRenderer);
	 * skinnedModel.update(0);
	 * const groundBuilder = new MeshBuilder();
	 * groundBuilder.addPart(createBoxGeometry(400, 2, 400), Matrix4.createTranslation(0, -1, 0), "#a0b0a0", { hasOutline: false });
	 * const ground = renderer.createMesh(groundBuilder.readArrays());
	 * const sunDirection = Vector3.create(-0.4, -1, -0.3);
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.setCharacterShadowEnabled(true);
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), sunDirection, 200, 1, 800);
	 * shadowMap.fitCharacterLightMatrix([{ center: [0, 40, 0], radius: 80 }], sunDirection);
	 * renderer.setShadow(shadowMap, 0.8);
	 * skinnedModelRenderer.setShadow(shadowMap, 0.8);
	 * skinnedModelRenderer.setReceivesCharacterShadow(true);
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.9, 1, 2000);
	 * camera.lookAt(Vector3.create(0, 120, 260), Vector3.create(0, 40, 0), Vector3.create(0, 1, 0));
	 * const modelMatrixElements = Matrix4.createIdentity().getElements();
	 * const queue = new DrawQueue3D();
	 * queue.addMesh(ground, Matrix4.createIdentity(), { receivesCharacterShadow: true });
	 * queue.addShadowCaster((passRenderer, passContext, lightViewProjectionElements) => {
	 * 	skinnedModelRenderer.drawDepth(skinnedModel, lightViewProjectionElements, modelMatrixElements);
	 * }, { castsShadow: false, castsCharacterShadow: true });
	 * queue.addPass(DrawStage3D.afterOpaque, () => {
	 * 	skinnedModelRenderer.draw(skinnedModel, camera.getViewProjectionMatrix().getElements(), modelMatrixElements, 0, 120, 260);
	 * });
	 * queue.drawShadows(renderer, shadowMap);
	 * queue.draw(renderer, camera);
	 */
	addShadowCaster(callback, options = EMPTY_OPTIONS) {
		this.#outerCasterList.push({ castsShadow: options.castsShadow !== false, castsCharacterShadow: options.castsCharacterShadow === true, callback: callback });
	}

	//==============================================================================
	// 모형 하나 담기. (null 이면 담지 않는다)
	//==============================================================================
	/**
	 * @param { object | null } mesh - ToonRenderer.createMesh 의 결과.
	 * @param { Matrix4 } modelMatrix - 모형 행렬. (draw 때까지 고치지 않는다)
	 * @param { object } [options] - ToonRenderer.drawMesh 의 꼴(material 은 ToonMaterial, LitMaterial, UnlitMaterial)과 castsShadow (기본 true), castsCharacterShadow (기본 false, 캐릭터 그림자 칸에도 드리움), group, isDepthPrepassed, lineId, hasScreenOutline (기본 true), hasCreaseLine (기본 true), depthRimStrength (기본 1, 0 ~ 1, 깊이 림의 세기, PostProcessStack.setDepthRim), screenReflection (0 ~ 1, 화면 공간 반사를 섞는 몫, 주지 않으면 LitMaterial 은 금속과 거칠기로 정하고 그 밖은 0, PostProcessStack.setScreenReflection), isHairShadowCaster (기본 false, 앞머리 그림자를 드리운다), receivesHairShadow (기본 false, 앞머리 그림자를 받는다, setHairShadow), isDrawnAfterPostProcess (기본 false, 후처리 뒤 그리기 자리로 보낸다).
	 */
	addMesh(mesh, modelMatrix, options = EMPTY_OPTIONS) {
		if (mesh === null || mesh === undefined) {
			return;
		}
		const item = this.pushItem(mesh, modelMatrix, null, null, 0, options);
		// 가운데의 월드 자리. (Matrix4.transformPoint 와 같은 셈, 새 객체를 짓지 않는다)
		const center = mesh.boundingCenter;
		const elements = modelMatrix.getElements();
		const depthPosition = item.depthPosition;
		depthPosition.x = elements[0] * center[0] + elements[4] * center[1] + elements[8] * center[2] + elements[12];
		depthPosition.y = elements[1] * center[0] + elements[5] * center[1] + elements[9] * center[2] + elements[13];
		depthPosition.z = elements[2] * center[0] + elements[6] * center[1] + elements[10] * center[2] + elements[14];
		const worldOffset = options.worldOffset;
		if (isWorldOffset(worldOffset)) {
			depthPosition.x += worldOffset[0];
			depthPosition.y += worldOffset[1];
			depthPosition.z += worldOffset[2];
		}
	}

	//==============================================================================
	// 스킨 모형 하나 담기. (드로어블마다 재질 하나, 뼈대와 모프는 모형의 지금 자세, 유니티 SkinnedMeshRenderer 처럼 다른 모형과 같은 빛, 그림자, 선, 후처리를 받는다)
	// - 드로어블마다 담은 것 하나다. (addMesh 를 드로어블마다 부른 것과 같다) 그래서 드로어블마다 정렬하고 거르고, 재질이 비치는 드로어블은 비치는 것으로 그린다.
	// - 재질: 꼴의 material 을 주면 그것(LitMaterial, SkinMaterial, UnlitMaterial, ToonMaterial), 주지 않으면 드로어블의 재질(모형 파일의 LitMaterial, SkinnedModel.setMaterial 과 getMaterial 로 바꾼 것)이다.
	//   머리카락 부위의 SkinMaterial 은 옅은 가장자리를 섞는 것을 하나 더 담는다. (SkinMaterial.getFringeMaterial)
	//   툰으로 그리려면 ToonMaterial 을 준다. (조각이 없는 것도 된다) 툰의 텍스처는 꼴의 baseColorTexture 같은 칸에 렌더러의 createTexture 로 지은 것을 준다.
	// - 꼴(options)은 모형 전체에 건다. 드로어블마다 다르게 할 것은 drawableOptionsList 에 { drawable, options } 로 준다. options 가 준 칸만 모형 전체의 꼴을 덮는다.
	//   drawable 은 드로어블 번호나 이름이다. 이름은 재질 이름(materialName)이나 메시 노드의 이름이고 같은 이름이 여럿이면 모두에 걸린다. 한 드로어블에 여럿이 맞으면 목록의 뒤 것이다.
	// - 선 번호(lineId)를 주지 않으면 드로어블이 모두 첫 드로어블의 담은 차례 번호를 같이 쓴다. (모형 하나가 물체 하나라 드로어블 사이에 번호로 생기는 선이 없다, 드로어블마다의 꼴로 lineId 를 주면 갈린다)
	// - 화면 밖 거르기와 점광 고르기는 드로어블마다 지금 자세의 경계 구로, 프로브는 모형 전체의 경계 구 가운데(꼴의 probeAnchor 를 주면 그 자리)로 한다.
	// - 담는 것은 행렬과 관절 행렬의 참조다. SkinnedModel.update 나 applyPose 로 자세를 셈한 뒤 담고, draw 때까지 자세를 바꾸지 않는다. 꼴 객체는 담을 때 베껴 둔다.
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 담을 모형.
	 * @param { Matrix4 } modelMatrix - 모형 행렬. (draw 때까지 고치지 않는다)
	 * @param { object } [options] - 모형 전체에 거는 addMesh 의 꼴. (jointMatrices 와 morphWeights 는 모형의 것이라 읽지 않는다)
	 * @param { Array<{ drawable: (number | string), options: object }> } [drawableOptionsList] - 드로어블마다의 꼴. (기본 없음)
	 * @example <caption>스킨 모형을 툰 땅과 같은 빛과 그림자와 바깥선으로 그리기</caption>
	 * import { ToonRenderer, DrawQueue3D, ScreenOutline, MeshBuilder, createBoxGeometry, ShadowMap, SkinnedModel, ToonMaterial, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * const secondModel = skinnedModel.createInstance();
	 * const groundBuilder = new MeshBuilder();
	 * groundBuilder.addPart(createBoxGeometry(400, 2, 400), Matrix4.createTranslation(0, -1, 0), "#a0b0a0", { hasOutline: false });
	 * const ground = renderer.createMesh(groundBuilder.readArrays());
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.4, -1, -0.3), 200, 1, 800);
	 * renderer.setShadow(shadowMap, 0.8);
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.9, 1, 2000);
	 * camera.lookAt(Vector3.create(0, 120, 260), Vector3.create(0, 40, 0), Vector3.create(0, 1, 0));
	 * const toonMaterial = new ToonMaterial({ name: "fur" });
	 * const queue = new DrawQueue3D();
	 * queue.setScreenOutline(new ScreenOutline(webGL2RenderingContext));
	 * for (let frameIndex = 0; frameIndex < 3; ++frameIndex) {
	 * 	skinnedModel.update(1 / 60);
	 * 	secondModel.update(1 / 60);
	 * 	queue.clear();
	 * 	queue.addMesh(ground, Matrix4.createIdentity());
	 * 	queue.addSkinnedModel(skinnedModel, Matrix4.createTranslation(-50, 0, 0));
	 * 	queue.addSkinnedModel(secondModel, Matrix4.createTranslation(50, 0, 0), { tintColor: [1, 0.8, 0.7, 1] }, [{ drawable: 0, options: { material: toonMaterial } }]);
	 * 	queue.drawShadows(renderer, shadowMap);
	 * 	queue.draw(renderer, camera);
	 * }
	 * if (queue.getItemCount() !== 3) {
	 * 	throw new Error("unexpected item count " + queue.getItemCount());
	 * }
	 */
	addSkinnedModel(skinnedModel, modelMatrix, options = EMPTY_OPTIONS, drawableOptionsList = EMPTY_DRAWABLE_OPTIONS_LIST) {
		const drawableList = skinnedModel.getDrawableList();
		const skinList = skinnedModel.getSkinList();
		const nodeList = skinnedModel.getNodeList();
		const sharedLineId = this.#itemCount % SCREEN_OUTLINE_MAXIMUM_LINE_ID + 1;
		const optionsPool = this.#skinnedOptionsPool;
		for (let drawableIndex = 0; drawableIndex < drawableList.length; ++drawableIndex) {
			const drawable = drawableList[drawableIndex];
			const itemIndex = this.#itemCount;
			let itemOptions = optionsPool[itemIndex];
			if (itemOptions === undefined) {
				itemOptions = {};
				optionsPool[itemIndex] = itemOptions;
			}
			writeSkinnedDrawOptions(itemOptions, options, findDrawableOptions(drawableOptionsList, nodeList, drawable, drawableIndex), drawable, skinList[drawable.skinIndex].jointMatrixArray);
			if (typeof itemOptions.lineId !== "number") {
				itemOptions.lineId = sharedLineId;
			}
			this.addMesh(drawable.mesh, modelMatrix, itemOptions);
			// 같은 드로어블을 섞는 패스에 한 번 더 그리는 재질. (SkinMaterial 의 머리카락, 컷아웃이 버린 옅은 가장자리)
			const blendedMaterial = itemOptions.material !== undefined && itemOptions.material !== null ? itemOptions.material.readBlendedPassMaterial() : null;
			if (blendedMaterial !== null) {
				let blendedOptions = optionsPool[itemIndex + 1];
				if (blendedOptions === undefined) {
					blendedOptions = {};
					optionsPool[itemIndex + 1] = blendedOptions;
				}
				for (const name in blendedOptions) {
					delete blendedOptions[name];
				}
				System.Object.assign(blendedOptions, itemOptions, { material: blendedMaterial, castsShadow: false, castsCharacterShadow: false });
				this.addMesh(drawable.mesh, modelMatrix, blendedOptions);
			}
		}
	}

	//==============================================================================
	// 남겨 두는 그리기 항목 짓기. (한 번 짓고 쥐어 두었다가 프레임마다 addItem 으로 담는다, new DrawItem3D 와 같다)
	//==============================================================================
	/**
	 * @param { object | null } mesh - ToonRenderer.createMesh 의 결과.
	 * @param { Matrix4 } modelMatrix - 모형 행렬. (복사해 쥔다, 바꾸면 그 항목의 setModelMatrix)
	 * @param { object } [options] - addMesh 와 같은 꼴. (쥐어 둔다, 고치면 markDirty 나 setOption)
	 * @returns { DrawItem3D } 그리기 항목.
	 * @example <caption>부품마다 항목을 한 번 짓고 프레임마다 담기</caption>
	 * import { ToonRenderer, DrawQueue3D, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c08060");
	 * const boxMesh = renderer.createMesh(builder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 100);
	 * camera.lookAt(Vector3.create(0, 2, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const queue = new DrawQueue3D();
	 * const boxItem = queue.createItem(boxMesh, Matrix4.createTranslation(0, 0.5, 0), { tintColor: [1, 0.8, 0.8, 1], lineId: 1 });
	 * queue.clear();
	 * queue.addItem(boxItem);
	 * queue.draw(renderer, camera);
	 * boxItem.setOption("tintColor", [0.8, 1, 0.8, 1]);
	 */
	createItem(mesh, modelMatrix, options = {}) {
		return new DrawItem3D(mesh, modelMatrix, options);
	}

	//==============================================================================
	// 남겨 두는 그리기 항목 담기. (addMesh 와 같은 자리, 바뀜 표시가 없으면 앞서 푼 꼴을 그대로 쓴다)
	// - 꼴 객체를 프레임마다 견주거나 풀지 않는다. 꼴을 고쳤으면 그 항목의 markDirty 나 setOption, setOptions 를 부른다. (유니티 MeshRenderer, 언리얼 프리미티브 컴포넌트 꼴)
	// - 바뀐 것이 없는 항목은 그림자 캐시(onChange)도 견주지 않는다. 행렬을 바꾸면 setModelMatrix 로 넘긴다.
	//==============================================================================
	/**
	 * @param { DrawItem3D } drawItem - createItem 이나 new DrawItem3D 의 결과.
	 * @example <caption>남겨 두는 항목 담기</caption>
	 * import { DrawQueue3D, DrawItem3D, Matrix4 } from "./vanilla.js";
	 * const queue = new DrawQueue3D();
	 * const drawItem = new DrawItem3D(null, Matrix4.createIdentity(), { lineId: 3 });
	 * queue.clear();
	 * queue.addItem(drawItem);
	 */
	addItem(drawItem) {
		const mesh = drawItem.getMesh();
		if (mesh === null || mesh === undefined) {
			return;
		}
		this.addMesh(mesh, drawItem.getModelMatrix(), drawItem.getOptions());
		this.#itemList[this.#itemCount - 1].drawItem = drawItem;
	}

	//==============================================================================
	// 같은 모형 여럿 담기. (GPU 인스턴싱, 비어 있거나 null 이면 담지 않는다)
	//==============================================================================
	/**
	 * @param { object | null } mesh - ToonRenderer.createMesh 의 결과.
	 * @param { Array<object> } instances - { modelMatrix, tintColor, lineId (선택) } 의 배열.
	 * @param { object } [options] - addMesh 와 같다.
	 */
	addMeshInstanced(mesh, instances, options = EMPTY_OPTIONS) {
		if (mesh === null || mesh === undefined || instances.length === 0) {
			return;
		}
		const item = this.pushItem(mesh, null, instances, null, 0, options);
		const depthPosition = item.depthPosition;
		depthPosition.x = 0;
		depthPosition.y = 0;
		depthPosition.z = 0;
		for (const instance of instances) {
			const elements = instance.modelMatrix.getElements();
			depthPosition.x += elements[12];
			depthPosition.y += elements[13];
			depthPosition.z += elements[14];
			const worldOffset = isWorldOffset(instance.worldOffset) ? instance.worldOffset : options.worldOffset;
			if (isWorldOffset(worldOffset)) {
				depthPosition.x += worldOffset[0];
				depthPosition.y += worldOffset[1];
				depthPosition.z += worldOffset[2];
			}
		}
		depthPosition.x /= instances.length;
		depthPosition.y /= instances.length;
		depthPosition.z /= instances.length;
	}

	//==============================================================================
	// 영구 인스턴스 버퍼로 같은 모형 여럿 담기. (몸, 바깥선 껍데기, 그림자, 선의 판이 한 GPU 버퍼를 같이 쓰고 다시 올리지 않는다)
	// - 버퍼는 ToonRenderer.createInstanceBuffer 로 짓고 updateInstanceBuffer, updateInstanceBufferRange 로 고친다. 버퍼 전체의 경계로 통째 거른다.
	// - 인스턴스마다 선 번호는 꼴의 instanceLineId 칸, 없으면 options.lineId (주지 않으면 담은 차례 + 1).
	// - 그림자 캐시(ShadowUpdateMode.onChange)는 버퍼의 generation 으로 고친 것을 안다.
	//==============================================================================
	/**
	 * @param { object | null } mesh - ToonRenderer.createMesh 의 결과.
	 * @param { object | null } instanceBuffer - ToonRenderer.createInstanceBuffer 의 결과.
	 * @param { number } instanceCount - 그릴 인스턴스 수. (버퍼에 든 수를 넘으면 자른다, 0 이하면 담지 않는다)
	 * @param { object } [options] - addMesh 와 같다.
	 * @example <caption>같은 모양을 여러 개 놓은 밭을 한 번 올린 버퍼로 그리고 하나만 고치기</caption>
	 * import { ToonRenderer, DrawQueue3D, ScreenOutline, MeshBuilder, createOctahedronGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createOctahedronGeometry(0.3), Matrix4.createIdentity(), "#a89880");
	 * const rockMesh = renderer.createMesh(builder.readArrays());
	 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }, { name: "instanceLineId", size: 1 }]);
	 * const floatCount = instanceLayout.getFloatCount();
	 * const data = new Float32Array(floatCount * 25);
	 * for (let index = 0; index < 25; ++index) {
	 * 	data.set(Matrix4.createTranslation(index % 5 - 2, 0, Math.floor(index / 5) - 2).getElements(), index * floatCount);
	 * 	data.set([1, 1, 1, 1, 1 + index], index * floatCount + 16);
	 * }
	 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data, "dynamic");
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.lookAt(Vector3.create(0, 5, 6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const queue = new DrawQueue3D();
	 * queue.setScreenOutline(new ScreenOutline(webGL2RenderingContext));
	 * queue.addMeshInstanceBuffer(rockMesh, instanceBuffer, 25);
	 * queue.draw(renderer, camera);
	 * const brokenRock = data.slice(12 * floatCount, 13 * floatCount);
	 * brokenRock.set([0.5, 0.5, 0.5, 1], 16);
	 * renderer.updateInstanceBufferRange(instanceBuffer, 12, brokenRock);
	 * queue.draw(renderer, camera);
	 */
	addMeshInstanceBuffer(mesh, instanceBuffer, instanceCount, options = EMPTY_OPTIONS) {
		if (mesh === null || mesh === undefined || instanceBuffer === null || instanceBuffer === undefined || instanceCount <= 0) {
			return;
		}
		const sphere = INSTANCE_BUFFER_SPHERE;
		const hasSphere = writeInstanceBufferSphere(sphere, mesh, instanceBuffer);
		const item = this.pushItem(mesh, null, null, instanceBuffer, instanceCount, options);
		item.depthPosition.x = hasSphere ? sphere[0] : 0;
		item.depthPosition.y = hasSphere ? sphere[1] : 0;
		item.depthPosition.z = hasSphere ? sphere[2] : 0;
		const worldOffset = options.worldOffset;
		if (isWorldOffset(worldOffset)) {
			item.depthPosition.x += worldOffset[0];
			item.depthPosition.y += worldOffset[1];
			item.depthPosition.z += worldOffset[2];
		}
	}

	//==============================================================================
	// 그릴 꼴이 비치는지. (alpha 나 틴트의 알파가 1 보다 작거나 섞는 방식이 곧은 알파가 아님)
	//==============================================================================
	/**
	 * @param { object } options - 그리기 꼴.
	 * @returns { boolean } 비치면 true.
	 */
	isTransparentOptions(options) {
		const alpha = options.alpha !== undefined ? options.alpha : 1;
		const tintAlpha = options.tintColor !== undefined ? options.tintColor[3] : 1;
		const blendMode = options.blendMode !== undefined ? options.blendMode : ToonBlendMode.alpha;
		return alpha < 1 || tintAlpha < 1 || blendMode !== ToonBlendMode.alpha;
	}

	//==============================================================================
	// 그림자 깊이 그리기. (재질의 ShadowCaster 패스로 드리우는 불투명한 것만, 앞의 프레임버퍼와 뷰포트는 되돌린다)
	// - 판에 캐릭터 칸이 있으면 castsCharacterShadow 를 켠 것을 그 칸에도 그린다. (칸마다 바뀐 것을 따로 견준다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } shadowMap - ShadowMap.
	 */
	drawShadows(renderer, shadowMap) {
		// 렌더러가 해 그림자를 받지 않으면(품질 항목 shadowEnabled 가 꺼짐, setShadowEnabled(false)) 드리우개 패스를 건너뛴다. (판의 갱신 방식과 구운 판은 그대로)
		// 그림자 패스는 beginFrame 앞에 돌아 렌더러의 품질 따름을 먼저 건다. (같은 프레임의 받기와 같은 값, 바뀜 차례 번호가 같으면 아무것도 안 한다)
		renderer.followQualitySettings();
		if (!renderer.isShadowEnabled()) {
			return;
		}
		shadowMap.followQualitySettings();
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		FrameProfiler.beginGpuScopeOn(webGL2RenderingContext, "shadowMap");
		const lightKey = this.#lightKey;
		lightKey.set(shadowMap.getLightViewProjectionMatrix().getElements());
		lightKey[16] = shadowMap.getResolution();
		// 카메라 상대 렌더링의 그림자 패스는 64 비트 빛 이동으로 그린다. (32 비트 행렬이 같아도 큰 좌표의 작은 움직임에 다시 굽게)
		const isCameraRelative = renderer.isCameraRelativeRendering();
		lightKey[17] = isCameraRelative ? 1 : 0;
		writeSplitValues(lightKey, 18, isCameraRelative ? shadowMap.getLightBasis().translation : ZERO_RENDER_ORIGIN);
		renderer.beginTrustedOptions();
		try {
			this.drawShadowCasters(renderer, shadowMap.getShadowCache(), lightKey, shadowMap, null, false);
			if (shadowMap.getCharacterResolution() > 0) {
				lightKey.set(shadowMap.getCharacterLightViewProjectionMatrix().getElements());
				lightKey[16] = shadowMap.getCharacterResolution();
				lightKey[17] = isCameraRelative ? 1 : 0;
				writeSplitValues(lightKey, 18, isCameraRelative ? shadowMap.getCharacterLightBasis().translation : ZERO_RENDER_ORIGIN);
				this.drawShadowCasters(renderer, shadowMap.getCharacterShadowCache(), lightKey, shadowMap, null, true);
			}
		}
		finally {
			renderer.endTrustedOptions();
			FrameProfiler.endGpuScopeOn(webGL2RenderingContext);
		}
	}

	//==============================================================================
	// 점광과 스포트라이트 그림자 깊이 그리기. (재질의 ShadowCaster 패스로 드리우는 불투명한 것을 아틀라스의 칸마다, 앞의 프레임버퍼와 뷰포트는 되돌린다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } shadowAtlas - ShadowAtlas. (updateLights 를 부른 것)
	 * @example <caption>점광 그림자를 굽고 받기</caption>
	 * import { ToonRenderer, DrawQueue3D, MeshBuilder, createBoxGeometry, createSphereGeometry, ShadowAtlas, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(4, 0.2, 4), Matrix4.createTranslation(0, -0.1, 0), "#8090a0", { hasOutline: false });
	 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createTranslation(0, 0.5, 0), "#f0e0d0", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.setPointLights([{ position: [1, 2, 1], color: [1, 0.85, 0.6], intensity: 4, range: 8, castsShadow: true }]);
	 * const shadowAtlas = new ShadowAtlas(webGL2RenderingContext, 1024);
	 * shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
	 * renderer.setLocalShadows(shadowAtlas, 1);
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.lookAt(Vector3.create(0, 3, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const queue = new DrawQueue3D();
	 * queue.addMesh(mesh, Matrix4.createIdentity());
	 * queue.drawLocalShadows(renderer, shadowAtlas);
	 * queue.draw(renderer, camera);
	 */
	drawLocalShadows(renderer, shadowAtlas) {
		// 렌더러가 점광 그림자를 받지 않으면(품질 항목 localShadowEnabled 가 꺼짐, setLocalShadowEnabled(false)) 드리우개 패스를 건너뛴다.
		renderer.followQualitySettings();
		if (!renderer.isLocalShadowEnabled()) {
			return;
		}
		shadowAtlas.followQualitySettings();
		const tileCount = shadowAtlas.getTileCount();
		if (this.#localLightKey.length !== 2 + tileCount * 25) {
			this.#localLightKey = new System.Float32Array(2 + tileCount * 25);
		}
		const lightKey = this.#localLightKey;
		lightKey[0] = shadowAtlas.getResolution();
		const isCameraRelative = renderer.isCameraRelativeRendering();
		lightKey[1] = isCameraRelative ? 1 : 0;
		for (let tileIndex = 0; tileIndex < tileCount; ++tileIndex) {
			const tile = shadowAtlas.getTile(tileIndex);
			const offset = 2 + tileIndex * 25;
			lightKey.set(tile.viewProjectionMatrix.getElements(), offset);
			lightKey[offset + 16] = tile.x;
			lightKey[offset + 17] = tile.y;
			lightKey[offset + 18] = tile.size;
			writeSplitValues(lightKey, offset + 19, isCameraRelative ? tile.position : ZERO_RENDER_ORIGIN); // 64 비트 빛 자리. (카메라 상대 렌더링의 칸 원점)
		}
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		FrameProfiler.beginGpuScopeOn(webGL2RenderingContext, "localShadowMap");
		renderer.beginTrustedOptions();
		try {
			this.drawShadowCasters(renderer, shadowAtlas.getShadowCache(), lightKey, null, shadowAtlas, false);
		}
		finally {
			renderer.endTrustedOptions();
			FrameProfiler.endGpuScopeOn(webGL2RenderingContext);
		}
	}

	//==============================================================================
	// 그림자 드리우개 그리기. (그림자 판의 갱신 방식대로 다시 그리거나 건너뛴다, 재질의 ShadowCaster 패스로 드리우는 불투명한 것만)
	// - everyFrame: 판을 비우고 전부 그린다.
	// - interval: N 프레임마다(처음과 requestUpdate 뒤에는 바로) 판을 비우고 전부 그린다. 사이의 프레임은 그리지 않는다.
	// - onChange: 드리우개를 담은 차례로 앞의 프레임과 견준다. (모형, 재질, 행렬, 뼈대처럼 깊이에 닿는 것만, 틴트와 색 같은 재질 값으로 바뀌는 정렬 차례로 견주지 않는다)
	//   SHADOW_STATIC_FRAME_COUNT 프레임 그대로인 것은 구운 판에 굽고,
	//   나머지(움직이는 것, 정점 조각이 있는 재질)는 매 프레임 구운 판을 판에 옮긴 뒤 그 위에 덧그린다.
	//   구운 것이 바뀌거나 빠지거나 새로 구울 것이 생기거나 requestUpdate 를 부르면 다시 굽는다. 움직이는 것이 없고 판이 구운 판과 같으면 아무것도 그리지 않는다.
	//   빛 행렬이나 칸이 바뀐 프레임은 전부를 판에 바로 그리고, 빛이 멈춘 다음 프레임에 굽는다.
	//   깊이는 LEQUAL 로 가장 가까운 것이 남으므로 굽고 덧그린 판은 전부를 한 번에 그린 판과 같다.
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } shadowCache - ShadowMap 이나 ShadowAtlas 의 getShadowCache().
	 * @param { Float32Array } lightKey - 빛 행렬과 판의 꼴. (다르면 다시 굽는다)
	 * @param { object | null } shadowMap - 해 그림자의 ShadowMap. (아니면 null)
	 * @param { object | null } shadowAtlas - 점광과 스포트라이트 그림자의 ShadowAtlas. (아니면 null, 칸마다 그린다)
	 * @param { boolean } isCharacter - 해 그림자 판의 캐릭터 칸이면 true. (castsCharacterShadow 를 켠 것만 그린다)
	 * @private
	 */
	drawShadowCasters(renderer, shadowCache, lightKey, shadowMap, shadowAtlas, isCharacter) {
		this.resolveItems(renderer);
		const casterList = this.#casterList;
		const opaqueItemList = this.readOpaqueItemList();
		let casterCount = 0;
		for (let index = 0; index < opaqueItemList.length; ++index) {
			const item = opaqueItemList[index];
			if (isCharacter ? item.castsCharacterShadow : item.castsShadow) {
				casterList[casterCount] = item;
				casterCount += 1;
			}
		}
		setListLength(casterList, casterCount);
		const updateMode = shadowCache.updateMode;
		if (updateMode === ShadowUpdateMode.everyFrame) {
			shadowCache.casterRecords.length = 0;
			shadowCache.lightKey = null;
			shadowCache.hasCache = false;
			this.drawShadowPass(renderer, shadowCache, "live", casterList, shadowMap, shadowAtlas, isCharacter);
			return;
		}
		if (updateMode === ShadowUpdateMode.interval) {
			const isDue = shadowCache.isUpdateRequested || shadowCache.frameCount % shadowCache.updateInterval === 0;
			shadowCache.frameCount += 1;
			if (isDue) {
				shadowCache.isUpdateRequested = false;
				shadowCache.hasCache = false;
				this.drawShadowPass(renderer, shadowCache, "live", casterList, shadowMap, shadowAtlas, isCharacter);
			}
			return;
		}

		// 바뀔 때만. (드리우개를 담은 차례로 견준다)
		const isLightChanged = !isSameValues(shadowCache.lightKey, lightKey);
		let isCacheStale = shadowCache.isUpdateRequested;
		shadowCache.isUpdateRequested = false;
		if (shadowCache.lightKey !== null && shadowCache.lightKey.length === lightKey.length) {
			shadowCache.lightKey.set(lightKey);
		}
		else {
			shadowCache.lightKey = lightKey.slice();
		}
		const recordList = shadowCache.casterRecords;
		for (let recordIndex = casterList.length; recordIndex < recordList.length; ++recordIndex) {
			isCacheStale = isCacheStale || recordList[recordIndex].isStatic;
		}
		if (recordList.length > casterList.length) {
			recordList.length = casterList.length;
		}
		// 기록은 담은 차례로 견준다. (정렬 차례는 재질 블록 같은 깊이에 닿지 않는 값으로도 바뀌어, 그 차례로 견주면 바뀌지 않은 드리우개도 다르게 보인다)
		const itemList = this.#itemList;
		let casterIndex = 0;
		for (let index = 0; index < this.#itemCount; ++index) {
			const item = itemList[index];
			if (item.isTransparent || item.isAfterPostProcess || !(isCharacter ? item.castsCharacterShadow : item.castsShadow)) {
				continue;
			}
			if (casterIndex >= recordList.length) {
				recordList.push({ mesh: null, material: undefined, cullMode: null, instanceBuffer: null, generation: -1, alphaTestBlock: null, alphaTestTexture: null, dissolveTexture: null, uvMotionTexture: null, values: new System.Float32Array(0), stableFrameCount: 0, isStatic: false, drawItem: null, changeSerial: -1 });
			}
			const record = recordList[casterIndex];
			casterIndex += 1;
			const material = item.state[DRAW_STATE_MATERIAL];
			const isVertexAnimated = material !== undefined && material !== null && material.getVertexChunk() !== "";
			if (this.isCasterChanged(record, item) || isVertexAnimated) {
				isCacheStale = isCacheStale || record.isStatic;
				record.isStatic = false;
				record.stableFrameCount = 0;
			}
			else {
				record.stableFrameCount += 1;
				if (!record.isStatic && record.stableFrameCount >= SHADOW_STATIC_FRAME_COUNT) {
					record.isStatic = true;
					isCacheStale = true;
				}
			}
			item.isStaticCaster = record.isStatic;
		}
		// 굽는 것과 덧그리는 것은 정렬 차례로 나눈다. (자동 인스턴싱으로 이어진 같은 것을 묶는다)
		const staticList = this.#staticCasterList;
		const dynamicList = this.#dynamicCasterList;
		let staticCount = 0;
		let dynamicCount = 0;
		for (let index = 0; index < casterList.length; ++index) {
			const item = casterList[index];
			if (item.isStaticCaster) {
				staticList[staticCount] = item;
				staticCount += 1;
			}
			else {
				dynamicList[dynamicCount] = item;
				dynamicCount += 1;
			}
		}
		setListLength(staticList, staticCount);
		setListLength(dynamicList, dynamicCount);
		if (isLightChanged) {
			// 빛이 바뀐 프레임은 전부를 판에 바로 그린다. (빛이 매 프레임 움직여도 굽고 옮기는 몫이 더 들지 않게, 구운 판은 빛이 멈춘 다음 프레임에 굽는다)
			shadowCache.hasCache = false;
			this.drawShadowPass(renderer, shadowCache, "live", casterList, shadowMap, shadowAtlas, isCharacter);
			return;
		}
		if (isCacheStale || (!shadowCache.hasCache && staticList.length > 0)) {
			shadowCache.hasCache = staticList.length > 0;
			if (shadowCache.hasCache) {
				this.drawShadowPass(renderer, shadowCache, "cache", staticList, shadowMap, shadowAtlas, isCharacter);
			}
			shadowCache.isDepthCurrent = false;
		}
		if (dynamicList.length > 0 || this.#outerCasterList.some((caster) => isCharacter ? caster.castsCharacterShadow : caster.castsShadow)) {
			this.drawShadowPass(renderer, shadowCache, shadowCache.hasCache ? "copy" : "live", dynamicList, shadowMap, shadowAtlas, isCharacter);
			return;
		}
		if (!shadowCache.isDepthCurrent) {
			this.drawShadowPass(renderer, shadowCache, shadowCache.hasCache ? "copy" : "live", dynamicList, shadowMap, shadowAtlas, isCharacter);
			shadowCache.isDepthCurrent = true;
		}
	}

	//==============================================================================
	// 그림자 깊이 패스 하나. (renderTarget 은 그림자 캐시의 판: live, cache, copy, 해 그림자면 판 하나, 아틀라스면 칸마다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } shadowCache - 그림자 캐시.
	 * @param { string } renderTarget - "live", "cache", "copy".
	 * @param { Array<object> } itemList - 그릴 드리우개.
	 * @param { object | null } shadowMap - 해 그림자의 ShadowMap.
	 * @param { object | null } shadowAtlas - 점광과 스포트라이트 그림자의 ShadowAtlas.
	 * @param { boolean } isCharacter - 해 그림자 판의 캐릭터 칸이면 true.
	 * @private
	 */
	drawShadowPass(renderer, shadowCache, renderTarget, itemList, shadowMap, shadowAtlas, isCharacter) {
		shadowCache.renderTarget = renderTarget;
		if (shadowAtlas !== null) {
			renderer.beginShadowAtlasPass(shadowAtlas);
			const tileCount = shadowAtlas.getTileCount();
			for (let tileIndex = 0; tileIndex < tileCount; ++tileIndex) {
				renderer.setShadowAtlasTile(shadowAtlas, tileIndex);
				this.drawCasterList(renderer, itemList);
				this.drawOuterCasters(renderer, renderTarget, isCharacter);
			}
		}
		else {
			if (isCharacter) {
				renderer.beginCharacterShadowPass(shadowMap);
			}
			else {
				renderer.beginShadowPass(shadowMap);
			}
			this.drawCasterList(renderer, itemList);
			this.drawOuterCasters(renderer, renderTarget, isCharacter);
		}
		renderer.endShadowPass();
	}

	//==============================================================================
	// 줄 밖 드리우개 그리기. (지금 묶은 판의 칸에, 움직이지 않는 것만 굽는 판에는 그리지 않는다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer. (그림자 패스 중)
	 * @param { string } renderTarget - "live", "cache", "copy".
	 * @param { boolean } isCharacter - 해 그림자 판의 캐릭터 칸이면 true.
	 * @private
	 */
	drawOuterCasters(renderer, renderTarget, isCharacter) {
		if (this.#outerCasterList.length === 0 || renderTarget === "cache") {
			return;
		}
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		renderer.pauseTrustedOptions(true);
		try {
			webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
			for (const caster of this.#outerCasterList) {
				if (isCharacter ? caster.castsCharacterShadow : caster.castsShadow) {
					caster.callback(renderer, webGL2RenderingContext, renderer.getPassViewProjectionElements());
				}
			}
		}
		finally {
			renderer.pauseTrustedOptions(false);
			webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
			webGL2RenderingContext.depthMask(true);
			renderer.applyShadowPassState();
			renderer.forgetAllUniformValues();
		}
	}

	//==============================================================================
	// 드리우개가 앞의 프레임과 다른지. (바뀐 것이 없는 DrawItem3D 는 견주지 않는다, 뼈대 행렬이 있거나 재질의 면 버리기가 바뀌었으면 견준다)
	//==============================================================================
	/**
	 * @param { object } record - 드리우개 기록.
	 * @param { object } item - 담은 것.
	 * @returns { boolean } 다르면 true.
	 * @private
	 */
	isCasterChanged(record, item) {
		const drawItem = item.drawItem;
		if (drawItem !== null && record.drawItem === drawItem && record.changeSerial === drawItem.getChangeSerial() && item.state[DRAW_STATE_JOINT_MATRICES] === null && item.state[DRAW_STATE_UV_MOTION] === null && record.alphaTestBlock === item.alphaTestBlock && record.cullMode === item.state[DRAW_STATE_CULL_MODE]) {
			return false;
		}
		const isChanged = writeCasterRecord(record, item);
		record.drawItem = drawItem;
		record.changeSerial = drawItem !== null ? drawItem.getChangeSerial() : -1;
		return isChanged;
	}

	//==============================================================================
	// 담은 것 그리기. (화면 공간 바깥선이 있으면 선의 판부터, beginFrameWithCamera 와 endFrame 을 스스로 부른다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } camera - Camera3D.
	 */
	draw(renderer, camera) {
		applyEngineFrameTime(renderer); // 셰이더 시간 애니메이션의 프레임 시각. (엔진이 없으면 렌더러 값 그대로)
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		FrameProfiler.beginGpuScopeOn(webGL2RenderingContext, "toonDrawQueue");
		renderer.beginTrustedOptions();
		let isAmbientOcclusionApplied = false;
		try {
			// 카메라 상대 렌더링이면 선의 판, 모서리 어둠, 비치는 것의 깊이, 후처리 뒤 그리기도 렌더러와 같은 상대 보기와 원점(카메라 눈)으로 한다.
			if (renderer.isCameraRelativeRendering()) {
				const eyePosition = camera.getEyePosition();
				const renderOrigin = [eyePosition.x, eyePosition.y, eyePosition.z];
				const relativeViewMatrix = camera.getRelativeViewMatrix();
				const projectionMatrix = camera.getProjectionMatrix();
				this.prepareHairShadow(renderer, relativeViewMatrix, projectionMatrix, renderOrigin);
				this.drawLineIds(renderer, relativeViewMatrix, projectionMatrix, renderOrigin);
				isAmbientOcclusionApplied = this.drawAmbientOcclusion(renderer, relativeViewMatrix, projectionMatrix, renderOrigin);
				renderer.beginFrameWithCamera(camera);
				const relativeViewElements = relativeViewMatrix.getElements();
				this.drawStages(renderer, (position) => {
					return readRelativeViewDepth(relativeViewElements, renderOrigin, position);
				});
				this.scheduleAfterPostProcess(renderer, relativeViewMatrix, projectionMatrix, camera.getRelativeViewProjectionMatrix(), renderOrigin);
				renderer.endFrame();
				return;
			}
			this.prepareHairShadow(renderer, camera.getViewMatrix(), camera.getProjectionMatrix());
			this.drawLineIds(renderer, camera.getViewMatrix(), camera.getProjectionMatrix());
			isAmbientOcclusionApplied = this.drawAmbientOcclusion(renderer, camera.getViewMatrix(), camera.getProjectionMatrix());
			renderer.beginFrameWithCamera(camera);
			this.drawStages(renderer, (position) => {
				return camera.readViewDepth(position.x, position.y, position.z);
			});
			this.scheduleAfterPostProcess(renderer, camera.getViewMatrix(), camera.getProjectionMatrix(), camera.getViewProjectionMatrix());
			renderer.endFrame();
		}
		finally {
			if (isAmbientOcclusionApplied) {
				renderer.setAmbientOcclusionTexture(null);
			}
			renderer.endTrustedOptions();
			FrameProfiler.endGpuScopeOn(webGL2RenderingContext);
		}
	}

	//==============================================================================
	// 보기와 투영 행렬로 담은 것 그리기. (Camera3D 없이, beginFrameWithMatrices 와 endFrame 을 스스로 부른다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Matrix4 } viewMatrix - 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 투영 행렬.
	 */
	drawWithMatrices(renderer, viewMatrix, projectionMatrix) {
		applyEngineFrameTime(renderer); // 셰이더 시간 애니메이션의 프레임 시각. (엔진이 없으면 렌더러 값 그대로)
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		FrameProfiler.beginGpuScopeOn(webGL2RenderingContext, "toonDrawQueue");
		renderer.beginTrustedOptions();
		let isAmbientOcclusionApplied = false;
		try {
			if (renderer.isCameraRelativeRendering()) {
				const relativeView = readRelativeView(viewMatrix);
				const renderOrigin = relativeView.origin;
				const relativeViewMatrix = relativeView.viewMatrix;
				this.prepareHairShadow(renderer, relativeViewMatrix, projectionMatrix, renderOrigin);
				this.drawLineIds(renderer, relativeViewMatrix, projectionMatrix, renderOrigin);
				isAmbientOcclusionApplied = this.drawAmbientOcclusion(renderer, relativeViewMatrix, projectionMatrix, renderOrigin);
				renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
				const relativeViewElements = relativeViewMatrix.getElements();
				this.drawStages(renderer, (position) => {
					return readRelativeViewDepth(relativeViewElements, renderOrigin, position);
				});
				this.scheduleAfterPostProcess(renderer, relativeViewMatrix, projectionMatrix, null, renderOrigin);
				renderer.endFrame();
				return;
			}
			this.prepareHairShadow(renderer, viewMatrix, projectionMatrix);
			this.drawLineIds(renderer, viewMatrix, projectionMatrix);
			isAmbientOcclusionApplied = this.drawAmbientOcclusion(renderer, viewMatrix, projectionMatrix);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			const elements = viewMatrix.getElements();
			this.drawStages(renderer, (position) => {
				return -(elements[2] * position.x + elements[6] * position.y + elements[10] * position.z + elements[14]);
			});
			this.scheduleAfterPostProcess(renderer, viewMatrix, projectionMatrix, null);
			renderer.endFrame();
		}
		finally {
			if (isAmbientOcclusionApplied) {
				renderer.setAmbientOcclusionTexture(null);
			}
			renderer.endTrustedOptions();
			FrameProfiler.endGpuScopeOn(webGL2RenderingContext);
		}
	}

	//==============================================================================
	// 프로브가 찍는 보기로 담은 것 그리기. (ReflectionProbeGroup.update 와 LightProbeGroup.update 의 콜백 안에서 부른다)
	// - 렌더러가 이미 연 프레임에 그린다. (beginFrame 과 endFrame 을 부르지 않는다) 화면 공간 바깥선, 모서리 어둠, 후처리와 후처리 뒤 그리기는 화면의 것이라 하지 않는다.
	// - 단계 콜백(addPass)은 부른다. 막힌 프로브를 가리는 뒷면 패스에서는 콜백과 비치는 것과 하늘을 건너뛴다.
	//==============================================================================
	/**
	 * @param { object } renderer - 콜백이 받은 ToonRenderer.
	 * @param { ProbeCaptureView } view - 콜백이 받은 보기.
	 * @example <caption>배경만 담은 줄로 반사 프로브 찍기</caption>
	 * import { ToonRenderer, DrawQueue3D, ReflectionProbeGroup, MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c0a080", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const staticQueue = new DrawQueue3D();
	 * staticQueue.addMesh(mesh, Matrix4.createTranslation(0, 0, -3), {});
	 * const probeGroup = new ReflectionProbeGroup(webGL2RenderingContext, { resolution: 16 });
	 * probeGroup.addProbe({ position: [0, 0, 0], minimum: [-4, -4, -4], maximum: [4, 4, 4] });
	 * if (!probeGroup.update(renderer, (captureRenderer, view) => staticQueue.drawProbeView(captureRenderer, view))) {
	 * 	throw new Error("the probe should be captured");
	 * }
	 */
	drawProbeView(renderer, view) {
		applyEngineFrameTime(renderer);
		const elements = view.viewMatrix.getElements();
		const eyePosition = view.position;
		const screenOutline = this.#screenOutline;
		this.#screenOutline = null;
		this.releaseDepthRim();
		this.releaseScreenReflection();
		this.#subsurfaceProjectionMatrix = null;
		this.#hairShadowFrame = null;
		this.#isPassSkipped = view.isBackface;
		renderer.beginTrustedOptions();
		try {
			this.drawStages(renderer, (position) => {
				return -(elements[2] * (position.x - eyePosition[0]) + elements[6] * (position.y - eyePosition[1]) + elements[10] * (position.z - eyePosition[2]));
			});
		}
		finally {
			renderer.endTrustedOptions();
			this.#isPassSkipped = false;
			this.#screenOutline = screenOutline;
		}
	}

	//==============================================================================
	// 후처리 뒤 그리기 맡기기. (draw 가 단계를 다 그린 뒤 부른다, 보낸 모형도 단계 콜백도 없으면 아무것도 하지 않음)
	// - 후처리를 맡겼으면 보기와 보기 투영 행렬을 복사해 두고 후처리의 addAfterPostProcessPass 에 넣는다. (end 가 drawAfterPostProcessFrame 을 부른다)
	// - 맡기지 않았으면 이 프레임의 맨 끝에 바로 그린다.
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Matrix4 } viewMatrix - 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 투영 행렬.
	 * @param { Matrix4 | null } viewProjectionMatrix - 이 프레임을 그린 보기 투영 행렬. (null 이면 투영 x 보기)
	 * @param { Array<number> | null } [renderOrigin] - 카메라 상대 렌더링의 렌더 원점. (기본 null 이면 월드 원점)
	 * @private
	 */
	scheduleAfterPostProcess(renderer, viewMatrix, projectionMatrix, viewProjectionMatrix, renderOrigin = null) {
		if (this.#afterPostProcessItemCount === 0 && !this.#hasAfterPostProcessPass) {
			return;
		}
		const postProcess = this.#postProcess;
		if (postProcess === null) {
			const viewElements = viewMatrix.getElements();
			this.drawAfterPostProcessItems(renderer, viewElements, renderOrigin !== null ? renderOrigin : ZERO_RENDER_ORIGIN);
			return;
		}
		this.#afterPostProcessRenderOrigin = renderOrigin;
		const storedViewProjectionMatrix = this.#afterPostProcessViewProjectionMatrix;
		this.#afterPostProcessViewMatrix.copyFrom(viewMatrix);
		if (viewProjectionMatrix !== null) {
			storedViewProjectionMatrix.copyFrom(viewProjectionMatrix);
		}
		else {
			storedViewProjectionMatrix.copyFrom(projectionMatrix);
			storedViewProjectionMatrix.multiply(viewMatrix);
		}
		if (this.#afterPostProcessRenderer === null) {
			postProcess.addAfterPostProcessPass(this.#afterPostProcessCallback);
		}
		this.#afterPostProcessRenderer = renderer;
	}

	//==============================================================================
	// 후처리 뒤 그리기 프레임. (PostProcessStack.end 가 끝 화면 판과 씬 깊이를 묶고 부른다)
	// - 렌더러를 화면 색 출력(setHdrOutput(false))으로 두고 draw 때의 보기 투영 행렬로 프레임을 열어 보낸 것을 그린 뒤 되돌린다.
	//==============================================================================
	/**
	 * @private
	 */
	drawAfterPostProcessFrame() {
		const renderer = this.#afterPostProcessRenderer;
		if (renderer === null) {
			return;
		}
		this.#afterPostProcessRenderer = null;
		const isHdrOutput = renderer.isHdrOutput();
		renderer.beginTrustedOptions();
		renderer.setHdrOutput(false);
		try {
			this.resolveItems(renderer);
			const renderOrigin = this.#afterPostProcessRenderOrigin;
			renderer.beginFrame(this.#afterPostProcessViewProjectionMatrix, renderOrigin);
			try {
				const viewElements = this.#afterPostProcessViewMatrix.getElements();
				this.drawAfterPostProcessItems(renderer, viewElements, renderOrigin !== null ? renderOrigin : ZERO_RENDER_ORIGIN);
			}
			finally {
				renderer.endFrame();
			}
		}
		finally {
			renderer.setHdrOutput(isHdrOutput);
			renderer.endTrustedOptions();
		}
	}

	//==============================================================================
	// 후처리 뒤 그리기로 보낸 것 그리기. (프레임 안에서, 단계 afterPostProcess 콜백 → 불투명한 것 담은 차례 → 비치는 것 먼 것부터)
	// - 비치는 것은 장면처럼 묶음(group)을 한 덩어리로 가운데 깊이로 정렬하고, 깊이 먼저(isDepthPrepassed)가 있으면 깊이만 먼저 그린다.
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Float32Array | Array<number> } viewElements - 보기 행렬의 원소. (비치는 것의 보기 깊이)
	 * @param { Array<number> } renderOrigin - 보기 행렬이 받는 점의 원점. (카메라 상대가 아니면 ZERO_RENDER_ORIGIN)
	 * @private
	 */
	drawAfterPostProcessItems(renderer, viewElements, renderOrigin) {
		this.runPasses(renderer, DrawStage3D.afterPostProcess);
		if (this.#afterPostProcessItemCount === 0) {
			return;
		}
		const itemList = this.#itemList;
		let transparentCount = 0;
		for (let index = 0; index < this.#itemCount; ++index) {
			const item = itemList[index];
			if (!item.isAfterPostProcess) {
				continue;
			}
			if (item.isTransparent) {
				transparentCount += 1;
				continue;
			}
			this.drawItem(renderer, item, item.options);
		}
		if (transparentCount === 0) {
			return;
		}
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		const entryList = this.#transparentList;
		const entryPool = this.#transparentPool;
		let entryCount = 0;
		for (let index = 0; index < this.#itemCount; ++index) {
			const item = itemList[index];
			if (!item.isAfterPostProcess || !item.isTransparent) {
				continue;
			}
			item.depth = readRelativeViewDepth(viewElements, renderOrigin, item.depthPosition);
			const group = item.state[DRAW_STATE_GROUP];
			let entry = null;
			if (group !== null) {
				for (let entryIndex = 0; entryIndex < entryCount; ++entryIndex) {
					if (entryList[entryIndex].group === group) {
						entry = entryList[entryIndex];
						break;
					}
				}
			}
			if (entry === null) {
				entry = entryPool[entryCount];
				if (entry === undefined) {
					entry = { depthSum: 0, itemList: [], itemCount: 0, isDepthPrepassed: false, group: null, averageDepth: 0, renderQueue: 0 };
					entryPool.push(entry);
				}
				entry.depthSum = 0;
				entry.itemCount = 0;
				entry.isDepthPrepassed = false;
				entry.group = group;
				entry.renderQueue = item.renderQueue;
				entryList[entryCount] = entry;
				entryCount += 1;
			}
			entry.depthSum += item.depth;
			entry.renderQueue = System.Math.min(entry.renderQueue, item.renderQueue); // 덩어리의 그리기 차례 값은 담긴 것 가운데 가장 작은 값.
			entry.itemList[entry.itemCount] = item;
			entry.itemCount += 1;
			entry.isDepthPrepassed = entry.isDepthPrepassed || item.state[DRAW_STATE_IS_DEPTH_PREPASSED];
		}
		setListLength(entryList, entryCount);
		for (const entry of entryList) {
			entry.averageDepth = entry.depthSum / entry.itemCount;
		}
		entryList.sort(compareTransparentEntry);
		webGL2RenderingContext.depthMask(false);
		for (const entry of entryList) {
			if (entry.isDepthPrepassed) {
				this.drawDepthPrepass(renderer, entry);
			}
			for (let index = 0; index < entry.itemCount; ++index) {
				const item = entry.itemList[index];
				this.drawItem(renderer, item, item.options);
				entry.itemList[index] = null; // 담은 칸을 쥐지 않게.
			}
			entry.group = null;
		}
		webGL2RenderingContext.depthMask(true);
	}

	//==============================================================================
	// 선의 판을 그리는 영역으로 뷰포트 맞추기. (화면 사각형이 있으면 그 사각형, 없으면 그대로)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @returns { Int32Array } 부르기 전의 뷰포트. (부르는 쪽이 되돌린다)
	 * @private
	 */
	applyLineViewport(renderer) {
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		const screenRect = renderer.getScreenRect();
		const viewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		if (screenRect !== null) {
			const left = System.Math.floor(screenRect.x);
			const bottom = System.Math.floor(viewport[3] - screenRect.y - screenRect.height);
			webGL2RenderingContext.viewport(viewport[0] + left, viewport[1] + bottom, System.Math.max(1, System.Math.round(screenRect.width)), System.Math.max(1, System.Math.round(screenRect.height)));
		}
		return viewport;
	}

	//==============================================================================
	// 깊이 림 그리기 준비. (선의 판의 보기와 투영을 적고, LOD 교차 페이드 값을 모은다, 꺼졌으면 적지 않는다)
	//==============================================================================
	/**
	 * @param { Matrix4 } viewMatrix - 선의 판을 그리는 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 투영 행렬.
	 * @returns { boolean } 깊이 림을 그릴 프레임이면 true. (그리기마다 applyDepthRimStrength 를 부른다)
	 * @private
	 */
	prepareDepthRim(viewMatrix, projectionMatrix) {
		this.releaseDepthRim();
		const postProcess = this.#postProcess;
		if (postProcess === null || !postProcess.isDepthRimEnabled()) {
			return false;
		}
		this.#depthRimViewMatrix = viewMatrix;
		this.#depthRimProjectionMatrix = projectionMatrix;
		this.collectLodFades();
		return true;
	}

	//==============================================================================
	// 담은 것의 LOD 교차 페이드 값 모으기. (readLodFadeShare 가 짝이 있는지 본다)
	//==============================================================================
	/**
	 * @private
	 */
	collectLodFades() {
		this.#lodFadeSet.clear();
		for (let index = 0; index < this.#itemCount; ++index) {
			const lodFade = this.#itemList[index].state[DRAW_STATE_LOD_FADE];
			if (lodFade < 1) {
				this.#lodFadeSet.add(lodFade);
			}
		}
	}

	//==============================================================================
	// LOD 교차 페이드로 보이는 몫 읽기. (선의 판은 디더를 하지 않는다)
	// - 혼자 나타나거나 사라지는 것은 보이는 몫이다. 두 단계가 서로 바뀌는 것(부호만 다른 짝이 있는 것)은 둘을 합쳐 다 덮으니 1 이다.
	//==============================================================================
	/**
	 * @param { object } item - 담은 것.
	 * @returns { number } 0 ~ 1.
	 * @private
	 */
	readLodFadeShare(item) {
		const lodFade = item.state[DRAW_STATE_LOD_FADE];
		if (lodFade < 1 && !this.#lodFadeSet.has(-lodFade)) {
			return lodFade >= 0 ? lodFade : 1 + lodFade;
		}
		return 1;
	}

	//==============================================================================
	// 그리기 하나가 쓰는 선 번호마다 부르기. (인스턴스마다 번호가 있으면 그 번호마다, 없는 것은 그리기의 번호로 한 번)
	//==============================================================================
	/**
	 * @param { object } item - 담은 것.
	 * @param { number } lineId - 이 그리기의 선 번호.
	 * @param { Function } callback - (선 번호) => void
	 * @private
	 */
	visitLineIds(item, lineId, callback) {
		if (item.instances === null) {
			callback(lineId);
			return;
		}
		let isLineIdUsed = false;
		for (const instance of item.instances) {
			if (typeof instance.lineId === "number") {
				callback(instance.lineId);
			}
			else if (!isLineIdUsed) {
				isLineIdUsed = true;
				callback(lineId);
			}
		}
	}

	//==============================================================================
	// 그리기 하나의 깊이 림 세기를 선 번호에 걸기. (꼴의 depthRimStrength, 1 이면 걸지 않는다, 앞의 세기를 적어 그린 뒤 되돌린다)
	// - 인스턴스마다 번호가 있으면 그 번호마다 건다. 인스턴스 버퍼의 instanceLineId 칸은 GPU 에 있어 읽지 못한다. (PostProcessStack.setDepthRimLineStrength 로 준다)
	// - LOD 교차 페이드로 혼자 나타나거나 사라지는 것은 보이는 몫을 곱한다. (선의 판은 디더를 하지 않는다) 두 단계가 서로 바뀌는 것(부호만 다른 짝이 있는 것)은 둘을 합쳐 다 덮으니 그대로다.
	//==============================================================================
	/**
	 * @param { object } item - 담은 것.
	 * @param { number } lineId - 이 그리기의 선 번호.
	 * @private
	 */
	applyDepthRimStrength(item, lineId) {
		const depthRimStrength = item.options.depthRimStrength;
		const strength = (typeof depthRimStrength === "number" ? depthRimStrength : 1) * this.readLodFadeShare(item);
		if (strength === 1) {
			return;
		}
		const postProcess = this.#postProcess;
		const lineStrengths = this.#depthRimLineStrengths;
		this.visitLineIds(item, lineId, (id) => {
			lineStrengths.push(id, postProcess.getDepthRimLineStrength(id));
			postProcess.setDepthRimLineStrength(id, strength);
		});
	}

	//==============================================================================
	// 깊이 림 그리기. (불투명한 것과 하늘 뒤, 바깥선 앞, drawLineIds 가 준비한 프레임만, 프로브가 찍는 보기에서는 하지 않는다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @private
	 */
	drawDepthRim(renderer) {
		if (this.#depthRimViewMatrix === null) {
			return;
		}
		const viewport = this.applyLineViewport(renderer);
		this.#postProcess.drawDepthRim(this.readLineSource().getLineTarget(), this.#depthRimViewMatrix, this.#depthRimProjectionMatrix, renderer.getLightSet().getLightEnvironment().getSunDirection());
		renderer.getWebGL2RenderingContext().viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
		this.releaseDepthRim();
		renderer.applyFrameState();
	}

	//==============================================================================
	// 깊이 림 준비 풀기. (선 번호에 건 세기를 되돌리고 적어 둔 행렬을 놓는다)
	//==============================================================================
	/**
	 * @private
	 */
	releaseDepthRim() {
		const postProcess = this.#postProcess;
		const lineStrengths = this.#depthRimLineStrengths;
		for (let index = lineStrengths.length - 2; index >= 0 && postProcess !== null; index -= 2) {
			postProcess.setDepthRimLineStrength(lineStrengths[index], lineStrengths[index + 1]);
		}
		lineStrengths.length = 0;
		this.#depthRimViewMatrix = null;
		this.#depthRimProjectionMatrix = null;
	}

	//==============================================================================
	// 표면 아래 흐림 그리기. (불투명한 몸 뒤, 앞머리 그림자와 하늘 앞, 후처리가 켰고 담은 것에 흐림을 받는 재질이 있을 때만, 프로브가 찍는 보기에서는 하지 않는다)
	// - 피부를 셰이더의 subsurface 패스로 한 번 더 그려 확산 조도를 받고, 후처리가 흐려 씬에 더한다. (SubsurfaceScatteringPass)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Array<object> } opaqueItemList - 정렬한 불투명한 것.
	 * @private
	 */
	drawSubsurfaceScattering(renderer, opaqueItemList) {
		const projectionMatrix = this.#subsurfaceProjectionMatrix;
		this.#subsurfaceProjectionMatrix = null;
		const postProcess = this.#postProcess;
		if (projectionMatrix === null || !this.#isSubsurfaceFound || postProcess === null || !postProcess.beginSubsurfaceScattering(projectionMatrix)) {
			return;
		}
		renderer.applyFrameState();
		renderer.setMeshBodyPass(ShaderPass.subsurface);
		try {
			for (const item of opaqueItemList) {
				if (item.isSubsurfaceScattered) {
					this.drawItem(renderer, item, item.options);
				}
			}
		}
		finally {
			renderer.setMeshBodyPass(ShaderPass.forward);
			const screenRect = renderer.getScreenRect();
			postProcess.endSubsurfaceScattering(projectionMatrix, screenRect !== null ? screenRect.height : null);
			renderer.applyFrameState();
		}
	}

	//==============================================================================
	// 화면 공간 반사를 그릴 줄인지. (후처리가 켰고, 담은 것이나 후처리의 선 번호 표에 반사하는 것이 있을 때)
	// - 담은 것은 drawLineIds 가 프레임마다 한 번 본다. (readReflectors, 켰을 때만)
	//==============================================================================
	/**
	 * @returns { boolean } 그리면 true.
	 * @private
	 */
	isScreenReflectionDrawn() {
		if (this.#screenReflectionViewMatrix !== null) {
			return true;
		}
		const postProcess = this.#postProcess;
		if (postProcess === null || !postProcess.isScreenReflectionEnabled()) {
			return false;
		}
		return this.#isReflectorFound || postProcess.readScreenReflectionEffect().getLineCount() > 0;
	}

	//==============================================================================
	// 담은 것마다 반사 꼴 읽기. (꼴의 screenReflection 이나 재질의 금속과 거칠기, 꺼졌으면 앞의 것을 지우기만 한다)
	// - 재질로 정한 Lit 은 몸이 환경 반사의 몫을 알파에 적고 섞기가 그것을 바꾼다. (바꾸기 길) 알파가 덮은 몫인 알파 출력과, 그 키워드가 없는 셰이더는 덮기 길이다.
	//==============================================================================
	/**
	 * @private
	 */
	readReflectors() {
		this.#isReflectorTextureFound = false;
		const postProcess = this.#postProcess;
		const isEnabled = postProcess !== null && postProcess.isScreenReflectionEnabled();
		if (!isEnabled && !this.#isReflectorFound) {
			return;
		}
		const maximumRoughness = isEnabled ? postProcess.getScreenReflection().maximumRoughness : 0;
		const isAlphaFree = isEnabled && !postProcess.isAlphaOutputEnabled();
		this.#isReflectorFound = false;
		this.#isReflectionShareFound = false;
		for (let index = 0; index < this.#itemCount; ++index) {
			const item = this.#itemList[index];
			const reflector = isEnabled && item.drawsDepthNormals ? readDrawReflector(item.options, item.state[DRAW_STATE_MATERIAL], maximumRoughness) : null;
			item.reflector = reflector;
			item.isReflectionShare = reflector !== null && reflector.fade > 0 && isAlphaFree && item.shader.readSceneKeywordBit("reflectionShare") !== 0;
			if (item.isReflectionShare) {
				reflector.isExchanged = true;
				reflector.coverage = reflector.fade;
			}
			this.#isReflectorFound = this.#isReflectorFound || reflector !== null;
			this.#isReflectorTextureFound = this.#isReflectorTextureFound || (reflector !== null && reflector.textureMode > 0);
			this.#isReflectionShareFound = this.#isReflectionShareFound || item.isReflectionShare;
		}
	}

	//==============================================================================
	// 화면 공간 반사 그리기 준비. (선의 판의 보기와 투영을 적고, LOD 교차 페이드 값을 모은다, 그리지 않을 줄이면 적지 않는다)
	//==============================================================================
	/**
	 * @param { Matrix4 } viewMatrix - 선의 판을 그리는 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 투영 행렬.
	 * @returns { boolean } 그릴 프레임이면 true. (그리기마다 applyScreenReflection 을 부른다)
	 * @private
	 */
	prepareScreenReflection(viewMatrix, projectionMatrix) {
		if (!this.isScreenReflectionDrawn()) {
			return false;
		}
		this.#screenReflectionViewMatrix = viewMatrix;
		this.#screenReflectionProjectionMatrix = projectionMatrix;
		this.collectLodFades();
		return true;
	}

	//==============================================================================
	// 그리기 하나의 반사 꼴을 선 번호에 걸기. (꼴의 screenReflection 이나 재질의 값, 앞의 값은 효과가 적어 두고 그린 뒤 되돌린다)
	// - 값을 주지 않고 재질도 반사하지 않는 그리기는 걸지 않는다. (게임이 setScreenReflectionLineStrength 로 준 번호가 남는다) 0 을 준 그리기는 지운다.
	// - LOD 교차 페이드로 혼자 나타나거나 사라지는 것은 보이는 몫을 곱한다.
	//==============================================================================
	/**
	 * @param { object } item - 담은 것.
	 * @param { number } lineId - 이 그리기의 선 번호.
	 * @private
	 */
	applyScreenReflection(item, lineId) {
		const reflector = item.reflector;
		if (reflector === null && typeof item.options.screenReflection !== "number") {
			return;
		}
		const share = reflector !== null ? this.readLodFadeShare(item) : 1;
		if (share !== 1) {
			reflector.reflectance = reflector.reflectance.map((value) => value * share);
			reflector.coverage *= share;
			reflector.grazing *= share;
		}
		const effect = this.#postProcess.readScreenReflectionEffect();
		this.visitLineIds(item, lineId, (id) => {
			effect.holdLineReflector(id, reflector);
		});
	}

	//==============================================================================
	// 화면 공간 반사 그리기. (불투명한 것과 하늘 뒤, 깊이 림과 바깥선 앞, drawLineIds 가 준비한 프레임만, 프로브가 찍는 보기에서는 하지 않는다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @private
	 */
	drawScreenReflection(renderer) {
		if (this.#screenReflectionViewMatrix === null) {
			return;
		}
		const viewport = this.applyLineViewport(renderer);
		this.#postProcess.drawScreenReflection(this.readLineSource().getLineTarget(), this.#screenReflectionViewMatrix, this.#screenReflectionProjectionMatrix);
		renderer.getWebGL2RenderingContext().viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
		this.releaseScreenReflection();
		renderer.applyFrameState();
	}

	//==============================================================================
	// 화면 공간 반사 준비 풀기. (선 번호에 건 값을 되돌리고 적어 둔 행렬을 놓는다)
	//==============================================================================
	/**
	 * @private
	 */
	releaseScreenReflection() {
		if (this.#screenReflectionViewMatrix === null) {
			return;
		}
		if (this.#postProcess !== null) {
			this.#postProcess.readScreenReflectionEffect().releaseHeldLines();
		}
		this.#screenReflectionViewMatrix = null;
		this.#screenReflectionProjectionMatrix = null;
	}

	//==============================================================================
	// 화면 공간 바깥선의 선의 판 그리기. (재질의 DepthNormals 패스, 맡긴 것이 없으면 아무것도 하지 않음, 그 패스를 내는 불투명한 것만, 화면 사각형이 있으면 그 사각형을 그리는 영역으로)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Matrix4 } viewMatrix - 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 투영 행렬.
	 * @param { Array<number> | null } [renderOrigin] - 카메라 상대 렌더링의 렌더 원점. (기본 null 이면 월드 원점, 보기 행렬은 그 원점을 뺀 점을 받는 것)
	 */
	drawLineIds(renderer, viewMatrix, projectionMatrix, renderOrigin = null) {
		this.#subsurfaceProjectionMatrix = projectionMatrix; // 표면 아래 흐림이 쓸 이 프레임의 투영.
		this.resolveItems(renderer);
		this.releaseScreenReflection();
		this.readReflectors();
		const screenOutline = this.readLineSource();
		if (screenOutline === null) {
			return;
		}
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		const viewport = this.applyLineViewport(renderer);
		const isDepthRimEnabled = this.prepareDepthRim(viewMatrix, projectionMatrix);
		const isScreenReflectionDrawn = this.prepareScreenReflection(viewMatrix, projectionMatrix);
		screenOutline.setTextureStreaming(renderer.readActiveTextureStreaming()); // 디졸브 마스크와 알파 시험의 텍스처가 스트리밍 텍스처면 몸과 같은 단계를 읽게.
		screenOutline.setJointBlockRenderer(renderer); // 스킨 모형의 뼈 행렬은 렌더러의 모형마다 버퍼를 같이 쓴다. (몸과 그림자가 이미 올렸으면 묶기만 한다)
		// 거칠기나 금속 텍스처를 따라 반사하는 것이 있는 프레임만 재질 판을 같이 그린다.
		const isMaterialDrawn = isScreenReflectionDrawn && this.#isReflectorTextureFound;
		// 모서리 어둠을 셈하는 프레임은 줄인 선의 판을 쓰지 못한다. (몸의 화소와 하나씩 짝이다)
		const postProcess = this.#postProcess;
		screenOutline.setFullResolutionRequired(postProcess !== null && (postProcess.isAmbientOcclusionEnabled() || postProcess.isCapsuleOcclusionApplied()));
		if (screenOutline.beginLineIds(viewMatrix, projectionMatrix, renderOrigin, isMaterialDrawn)) {
			// 자동 인스턴싱: 보통 모형은 담은 차례로 거르고 초점 거리에 더한 뒤(acceptMesh), 같은 모형과 선 꼴인 것을 모아 인스턴스 그리기 한 번으로.
			// (번호는 인스턴스마다, 깊이가 같은 곳이 아니면 그리는 차례와 상관없이 같은 판)
			// 감기를 뒤집는 것(행렬식이 음수, 거울에 비친 모습)은 뒤집는 것끼리 묶는다. 묶지 않는 것(인스턴스 묶음, 인스턴스 버퍼, 뼈대)을 만나면 모은 것을 먼저 그려 그것과의 차례는 담은 차례 그대로 둔다. (선의 판은 LEQUAL)
			const lineMatrices = this.#lineMatrices;
			const lineIds = this.#lineIds;
			this.#lineMatrixCount = 0;
			this.#lineGroupCount = 0;
			this.#lineGroupSerial += 1;
			this.#lineBatchSlotCount = 0;
			const itemList = this.#itemList;
			this.countLineJoints();
			for (let itemIndex = 1; itemIndex <= this.#itemCount; ++itemIndex) {
				const item = itemList[itemIndex - 1];
				if (!item.drawsDepthNormals) {
					continue;
				}
				const stateLineId = item.state[DRAW_STATE_LINE_ID];
				const lineId = stateLineId !== null ? stateLineId : (itemIndex - 1) % SCREEN_OUTLINE_MAXIMUM_LINE_ID + 1;
				if (isDepthRimEnabled) {
					this.applyDepthRimStrength(item, lineId);
				}
				if (isScreenReflectionDrawn) {
					this.applyScreenReflection(item, lineId);
				}
				if (item.instanceBuffer !== null) {
					this.flushLineGroups(screenOutline);
					screenOutline.drawMeshInstanceBuffer(item.mesh, item.instanceBuffer, item.instanceCount, lineId, item.options);
					continue;
				}
				if (item.instances !== null) {
					this.flushLineGroups(screenOutline);
					screenOutline.drawMeshInstanced(item.mesh, item.instances, lineId, item.options);
					continue;
				}
				// 모프 가중치를 준 것, 디졸브를 켠 것, 텍스처 좌표의 움직임을 준 것, 저만의 뼈대를 쓰는 것은 하나씩 그린다. (몸의 자동 인스턴싱과 같은 가름, isSameBatchState, 묶으면 첫 모형의 뼈대나 가중치, 디졸브 값으로 모두 그린다)
				const jointMatrices = item.state[DRAW_STATE_JOINT_MATRICES];
				if ((jointMatrices !== null && this.#lineJointCounts.get(jointMatrices) < 2) || (item.mesh.vertexBuffer === null && jointMatrices === null) || item.state[DRAW_STATE_MORPH_WEIGHTS] !== null || item.state[DRAW_STATE_DISSOLVE_AMOUNT] > 0 || item.state[DRAW_STATE_UV_MOTION] !== null) {
					this.flushLineGroups(screenOutline);
					screenOutline.drawMesh(item.mesh, item.modelMatrix, lineId, item.options);
					continue;
				}
				const options = item.options;
				if (!screenOutline.acceptMesh(item.mesh, item.modelMatrix.getElements(), item.state[DRAW_STATE_IS_CULLED], options.worldOffset)) {
					continue;
				}
				const lineFlags = (options.hasCreaseLine !== false ? 1 : 0) + (options.hasScreenOutline !== false ? 2 : 0);
				// 뒷면을 그리는 것은 면 버리기가 같은 것끼리, 알파 시험과 재질 텍스처는 재질 블록(문턱, 불투명도, UV)과 재질과 바탕 텍스처까지 같은 것끼리 묶는다. (모두 쓰지 않으면 모두 null)
				const surfaceVariant = readLineSurfaceVariant(options, isMaterialDrawn);
				const lineCullMode = (surfaceVariant & ~LINE_VARIANT_MATERIAL_TARGET) !== 0 ? item.state[DRAW_STATE_CULL_MODE] : null;
				const isMaterialRead = (surfaceVariant & (LINE_VARIANT_ALPHA_TEST | LINE_VARIANT_MATERIAL)) !== 0;
				const alphaTestBlock = isMaterialRead ? item.materialBlock : null;
				const alphaTestMaterial = isMaterialRead ? item.state[DRAW_STATE_MATERIAL] : null;
				const alphaTestTexture = isMaterialRead ? item.state[DRAW_STATE_BASE_COLOR_TEXTURE] : null;
				const indexStart = options.indexStart;
				const indexCount = options.indexCount;
				const isMirrored = item.mirrorSign === 1;
				// 모형마다 그 모형의 묶음을 잇는다. (모형마다 기억한 첫 묶음 자리, 묶음 번호가 지금 것이 아니면 비었다)
				let meshGroups = this.#lineGroupOfMesh.get(item.mesh);
				if (meshGroups === undefined) {
					meshGroups = { serial: -1, firstIndex: -1, lastIndex: -1 };
					this.#lineGroupOfMesh.set(item.mesh, meshGroups);
				}
				if (meshGroups.serial !== this.#lineGroupSerial) {
					meshGroups.serial = this.#lineGroupSerial;
					meshGroups.firstIndex = -1;
					meshGroups.lastIndex = -1;
				}
				const groupPool = this.#lineGroupPool;
				let group = null;
				for (let groupIndex = meshGroups.firstIndex; groupIndex >= 0; groupIndex = groupPool[groupIndex].nextIndex) {
					const candidate = groupPool[groupIndex];
					if (candidate.lineFlags === lineFlags && candidate.item.state[DRAW_STATE_JOINT_MATRICES] === jointMatrices && candidate.isMirrored === isMirrored && candidate.indexStart === indexStart && candidate.indexCount === indexCount && candidate.surfaceVariant === surfaceVariant && candidate.cullMode === lineCullMode && candidate.alphaTestBlock === alphaTestBlock && candidate.alphaTestMaterial === alphaTestMaterial && candidate.alphaTestTexture === alphaTestTexture && isSameWorldOffset(candidate.item.options.worldOffset, options.worldOffset)) {
						group = candidate;
						break;
					}
				}
				if (group === null) {
					const groupIndex = this.#lineGroupCount;
					group = groupPool[groupIndex];
					if (group === undefined) {
						group = { item: null, lineFlags: 0, isMirrored: false, indexStart: undefined, indexCount: undefined, surfaceVariant: 0, cullMode: null, alphaTestBlock: null, alphaTestMaterial: null, alphaTestTexture: null, itemIndexList: [], itemIndexCount: 0, nextIndex: -1 };
						groupPool.push(group);
					}
					group.item = item;
					group.lineFlags = lineFlags;
					group.isMirrored = isMirrored;
					group.indexStart = indexStart;
					group.indexCount = indexCount;
					group.surfaceVariant = surfaceVariant;
					group.cullMode = lineCullMode;
					group.alphaTestBlock = alphaTestBlock;
					group.alphaTestMaterial = alphaTestMaterial;
					group.alphaTestTexture = alphaTestTexture;
					group.itemIndexCount = 0;
					group.nextIndex = -1;
					this.#lineGroupCount = groupIndex + 1;
					if (meshGroups.lastIndex >= 0) {
						groupPool[meshGroups.lastIndex].nextIndex = groupIndex;
					}
					else {
						meshGroups.firstIndex = groupIndex;
					}
					meshGroups.lastIndex = groupIndex;
				}
				group.itemIndexList[group.itemIndexCount] = this.#lineMatrixCount;
				group.itemIndexCount += 1;
				this.pushLineMatrix(item.modelMatrix, lineId);
			}
			// 묶음마다 이어 담아 그린다. (뒤쪽 자리에 차례로 옮겨 담는다)
			this.flushLineGroups(screenOutline);
			screenOutline.endLineIds();
		}
		screenOutline.setJointBlockRenderer(null);
		webGL2RenderingContext.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
	}

	//==============================================================================
	// 뼈대 행렬마다 모형 행렬이 다른 그리기의 수 세기. (둘 이상이면 같은 자세를 여러 자리에 세운 것이라 선의 판에서 묶는다)
	//==============================================================================
	/**
	 * @private
	 */
	countLineJoints() {
		const lineJointCounts = this.#lineJointCounts;
		lineJointCounts.clear();
		let previousMatrix = null;
		let previousJoints = null;
		for (let itemIndex = 0; itemIndex < this.#itemCount; ++itemIndex) {
			const item = this.#itemList[itemIndex];
			const jointMatrices = item.state[DRAW_STATE_JOINT_MATRICES];
			if (jointMatrices === null || !item.drawsDepthNormals || (item.modelMatrix === previousMatrix && jointMatrices === previousJoints)) {
				continue;
			}
			previousMatrix = item.modelMatrix;
			previousJoints = jointMatrices;
			lineJointCounts.set(jointMatrices, (lineJointCounts.get(jointMatrices) ?? 0) + 1);
		}
	}

	//==============================================================================
	// 선의 판 묶음 그리기. (모은 묶음마다 행렬과 번호를 뒤쪽 자리에 이어 옮겨 담아 인스턴스 그리기 한 번, 묶음과 쓴 수를 비운다)
	//==============================================================================
	/**
	 * @param { object } screenOutline - ScreenOutline.
	 * @private
	 */
	flushLineGroups(screenOutline) {
		const lineMatrices = this.#lineMatrices;
		const lineIds = this.#lineIds;
		const groupPool = this.#lineGroupPool;
		for (let groupIndex = 0; groupIndex < this.#lineGroupCount; ++groupIndex) {
			const group = groupPool[groupIndex];
			const start = this.#lineMatrixCount;
			for (let index = 0; index < group.itemIndexCount; ++index) {
				const sourceIndex = group.itemIndexList[index];
				this.pushLineMatrix(lineMatrices[sourceIndex], lineIds[sourceIndex]);
			}
			screenOutline.drawMeshBatch(group.item.mesh, lineMatrices, lineIds, start, this.#lineMatrixCount - start, group.item.options, this.#lineBatchSlotCount, group.isMirrored);
			this.#lineBatchSlotCount += 1;
			group.item = null;
			group.alphaTestBlock = null;
			group.alphaTestMaterial = null;
			group.alphaTestTexture = null;
		}
		this.#lineGroupCount = 0;
		this.#lineGroupSerial += 1;
		this.#lineMatrixCount = 0;
	}

	//==============================================================================
	// 선의 판 행렬과 번호 하나 더하기. (쓴 수 자리에, 배열 길이를 줄이지 않는다)
	//==============================================================================
	/**
	 * @param { Matrix4 } matrix - 모형 행렬.
	 * @param { number } lineId - 선 번호.
	 * @private
	 */
	pushLineMatrix(matrix, lineId) {
		const index = this.#lineMatrixCount;
		this.#lineMatrices[index] = matrix;
		this.#lineIds[index] = lineId;
		this.#lineMatrixCount = index + 1;
	}

	//==============================================================================
	// 한 단계의 콜백 부르기. (부른 뒤 프레임의 그리기 상태를 다시 건다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { string } stage - DrawStage3D.
	 */
	runPasses(renderer, stage) {
		if (this.#isPassSkipped) {
			return;
		}
		let isRun = false;
		for (const pass of this.#passList) {
			if (pass.stage !== stage) {
				continue;
			}
			// 콜백은 렌더러로 바로 그릴 수 있다. (그 꼴은 그리기마다 견준다)
			renderer.pauseTrustedOptions(true);
			try {
				pass.callback(renderer, renderer.getWebGL2RenderingContext());
			}
			finally {
				renderer.pauseTrustedOptions(false);
			}
			isRun = true;
		}
		if (isRun) {
			renderer.applyFrameState();
		}
	}

	//==============================================================================
	// 단계마다 그리기. (beginFrame 과 endFrame 사이, readDepth(자리) 는 카메라에서의 보기 깊이)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Function } readDepth - ({ x, y, z }) 의 보기 깊이를 돌려준다.
	 */
	drawStages(renderer, readDepth) {
		this.resolveItems(renderer);
		const itemList = this.#itemList;
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		this.runPasses(renderer, DrawStage3D.beforeOpaque);

		// 1. 불투명한 몸. (인스턴스 묶음과 인스턴스 버퍼는 재질 추가 패스(바깥선 껍데기)까지 한 번에)
		// - 자동 인스턴싱: 정렬로 이어진 같은 모형, 같은 재질 블록의 보통 모형은 인스턴스 그리기 한 번으로. (거르기는 하나씩 먼저)
		const extraPassBatches = this.#extraPassBatches;
		const batchMatrices = this.#batchMatrices;
		this.#extraPassBatchCount = 0;
		this.#batchMatrixCount = 0;
		const opaqueItemList = this.readOpaqueItemList();
		// 화면 공간 반사를 그릴 프레임이면 재질로 반사하는 Lit 의 몸이 환경 반사의 몫을 알파에 적는다. (프로브가 찍는 보기에서는 적지 않는다)
		const isReflectionShareFrame = this.#isReflectionShareFound && this.#screenReflectionViewMatrix !== null;
		let itemIndex = 0;
		let slotIndex = 0;
		while (itemIndex < opaqueItemList.length) {
			const item = opaqueItemList[itemIndex];
			itemIndex += 1;
			if (item.options.isShadowOnly === true) {
				continue;
			}
			if (isReflectionShareFrame) {
				renderer.setReflectionShareWritten(item.isReflectionShare);
			}
			if (item.instances !== null || item.instanceBuffer !== null) {
				this.drawItem(renderer, item, item.options);
				continue;
			}
			// 화면 밖이면 drawMesh 가 걸러 센다. 바깥선도 담지 않는다.
			if (item.state[DRAW_STATE_IS_CULLED] && !renderer.isDrawVisible(item.mesh, item.modelMatrix, item.options)) {
				this.drawItem(renderer, item, item.options);
				continue;
			}
			const start = this.#batchMatrixCount;
			this.pushBatchMatrix(item.modelMatrix);
			itemIndex = this.collectBatch(renderer, opaqueItemList, itemIndex, item);
			const count = this.#batchMatrixCount - start;
			// 몸만. (재질 추가 패스는 몸을 다 그린 뒤 몰아 그린다, 꼴 객체를 새로 짓지 않아 렌더러가 꼴마다 기억한 재질 블록을 그대로 쓴다)
			renderer.setDrawEntryHint(item.options, item.entry);
			if (count === 1) {
				renderer.drawMeshBody(item.mesh, item.modelMatrix, item.options);
			}
			else {
				renderer.drawMeshBatch(item.mesh, batchMatrices, start, count, item.options, DRAW_PART_BODY, slotIndex);
			}
			if (this.hasExtraPass(item)) {
				const offset = this.#extraPassBatchCount;
				extraPassBatches[offset] = item;
				extraPassBatches[offset + 1] = start;
				extraPassBatches[offset + 2] = count;
				extraPassBatches[offset + 3] = slotIndex;
				this.#extraPassBatchCount = offset + 4;
			}
			if (count > 1) {
				slotIndex += 1;
			}
		}
		if (isReflectionShareFrame) {
			renderer.setReflectionShareWritten(false);
		}
		// 표면 아래 흐림. (피부의 확산 빛만 흐린다, 앞머리 그림자가 흐린 살갗에 곱해지게 그 앞에)
		this.drawSubsurfaceScattering(renderer, opaqueItemList);
		// 앞머리 그림자. (보이는 얼굴 화소에만 곱한다, 하늘과 바깥선과 비치는 것 앞에)
		this.drawHairShadow(renderer);
		this.runPasses(renderer, DrawStage3D.afterOpaque);
		// 배경 하늘. (빈 화소만 칠한다, 화면 공간 바깥선이 하늘 위에 그어지게 그 앞에)
		renderer.drawSky();
		// 화면 공간 반사. (깊이 림이 반사에 덮이지 않고, 바깥선과 비치는 것이 위에 덮이게 그 앞에)
		this.drawScreenReflection(renderer);
		// 깊이 림. (바깥선과 비치는 것이 위에 덮이게 그 앞에)
		this.drawDepthRim(renderer);

		// 2. 불투명한 것의 재질 추가 패스(툰 바깥선 껍데기)와 화면 공간 바깥선. (재질 추가 패스는 패스마다 몸과 같은 묶음)
		for (let passIndex = 0; passIndex < MATERIAL_EXTRA_PASS_LIST.length; ++passIndex) {
			const pass = MATERIAL_EXTRA_PASS_LIST[passIndex];
			for (let batchIndex = 0; batchIndex < this.#extraPassBatchCount; batchIndex += 4) {
				const item = extraPassBatches[batchIndex];
				if (this.isExtraPassDrawn(item, pass)) {
					this.drawExtraPass(renderer, pass, item, extraPassBatches[batchIndex + 1], extraPassBatches[batchIndex + 2], extraPassBatches[batchIndex + 3]);
				}
			}
		}
		for (let batchIndex = 0; batchIndex < this.#extraPassBatchCount; batchIndex += 4) {
			extraPassBatches[batchIndex] = null; // 담은 칸을 쥐지 않게. (수 칸은 그대로)
		}
		this.#extraPassBatchCount = 0;
		if (this.#screenOutline !== null) {
			this.#screenOutline.drawOutline();
			renderer.applyFrameState();
		}
		this.runPasses(renderer, DrawStage3D.afterOutline);

		// 3. 비치는 것. (묶음은 한 덩어리로, 그리기 차례 값 다음에 먼 것부터, 깊이는 쓰지 않음)
		// 덩어리 칸은 다시 쓴다. (묶음은 몇 개라 덩어리 목록에서 찾는다, 덩어리의 itemList 는 앞의 itemCount 칸)
		const entryList = this.#transparentList;
		const entryPool = this.#transparentPool;
		let entryCount = 0;
		for (let index = 0; index < this.#itemCount; ++index) {
			const item = itemList[index];
			if (!item.isTransparent || item.isAfterPostProcess) {
				continue;
			}
			item.depth = readDepth(item.depthPosition);
			const group = item.state[DRAW_STATE_GROUP];
			const isDepthPrepassed = item.state[DRAW_STATE_IS_DEPTH_PREPASSED];
			let entry = null;
			if (group !== null) {
				for (let entryIndex = 0; entryIndex < entryCount; ++entryIndex) {
					if (entryList[entryIndex].group === group) {
						entry = entryList[entryIndex];
						break;
					}
				}
			}
			if (entry === null) {
				entry = entryPool[entryCount];
				if (entry === undefined) {
					entry = { depthSum: 0, itemList: [], itemCount: 0, isDepthPrepassed: false, group: null, averageDepth: 0, renderQueue: 0 };
					entryPool.push(entry);
				}
				entry.depthSum = 0;
				entry.itemCount = 0;
				entry.isDepthPrepassed = false;
				entry.group = group;
				entry.renderQueue = item.renderQueue;
				entryList[entryCount] = entry;
				entryCount += 1;
			}
			entry.depthSum += item.depth;
			entry.renderQueue = System.Math.min(entry.renderQueue, item.renderQueue); // 덩어리의 그리기 차례 값은 담긴 것 가운데 가장 작은 값.
			entry.itemList[entry.itemCount] = item;
			entry.itemCount += 1;
			entry.isDepthPrepassed = entry.isDepthPrepassed || isDepthPrepassed;
		}
		setListLength(entryList, entryCount);
		if (entryList.length > 0) {
			for (const entry of entryList) {
				entry.averageDepth = entry.depthSum / entry.itemCount;
			}
			entryList.sort(compareTransparentEntry);
			webGL2RenderingContext.depthMask(false);
			for (const entry of entryList) {
				if (entry.isDepthPrepassed) {
					this.drawDepthPrepass(renderer, entry);
				}
				for (let index = 0; index < entry.itemCount; ++index) {
					const item = entry.itemList[index];
					this.drawItem(renderer, item, item.options);
					entry.itemList[index] = null; // 담은 칸을 쥐지 않게.
				}
				entry.group = null;
			}
			webGL2RenderingContext.depthMask(true);
		}
		this.runPasses(renderer, DrawStage3D.afterTransparent);
	}

	//==============================================================================
	// 비치는 것 덩어리의 깊이만 먼저 그리기. (색 쓰기를 끄고 깊이를 쓴 뒤 비치는 것의 상태(색 켬, 깊이 쓰기 끔)로 돌린다)
	// - 스텐실은 견주기만 한다. (색을 칠할 때 한 번만 바뀌게) 깊이 비교가 lessEqual 이 아닌 것은 먼저 그린 제 깊이가 제 색을 막으니 건너뛰고, 가짜 그림자도 건너뛴다.
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } entry - 비치는 것 덩어리.
	 * @private
	 */
	drawDepthPrepass(renderer, entry) {
		const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
		webGL2RenderingContext.colorMask(false, false, false, false);
		webGL2RenderingContext.depthMask(true);
		renderer.setDepthPrepass(true);
		for (let index = 0; index < entry.itemCount; ++index) {
			const item = entry.itemList[index];
			if (item.state[DRAW_STATE_DEPTH_COMPARE] === COMPARE_FUNCTION_LESS_EQUAL_INDEX && !item.state[DRAW_STATE_IS_FAKE_SHADOW]) {
				this.drawItem(renderer, item, item.options);
			}
		}
		renderer.setDepthPrepass(false);
		webGL2RenderingContext.colorMask(true, true, true, true);
		webGL2RenderingContext.depthMask(false);
	}

	//==============================================================================
	// 재질 추가 패스가 하나라도 있는지. (불투명한 몸 묶음을 재질 추가 패스 자리에 담을지)
	//==============================================================================
	/**
	 * @param { object } item - 담은 것. (보통 모형 하나, 푼 것)
	 * @returns { boolean } MATERIAL_EXTRA_PASS_LIST 가운데 그릴 패스가 있으면 true.
	 * @private
	 */
	hasExtraPass(item) {
		for (let passIndex = 0; passIndex < MATERIAL_EXTRA_PASS_LIST.length; ++passIndex) {
			if (this.isExtraPassDrawn(item, MATERIAL_EXTRA_PASS_LIST[passIndex])) {
				return true;
			}
		}
		return false;
	}

	//==============================================================================
	// 재질 추가 패스 하나를 그릴지. (재질의 셰이더가 그 패스를 내고 그리기가 그 패스를 쓸 때)
	// - outline: 툰 바깥선 껍데기. 꼴의 hasOutline 이 false 가 아니고 모형에 바깥선 껍데기가 있을 때.
	//==============================================================================
	/**
	 * @param { object } item - 담은 것. (푼 것)
	 * @param { string } pass - ShaderPass 의 값. (MATERIAL_EXTRA_PASS_LIST 의 것)
	 * @returns { boolean } 그리면 true.
	 * @private
	 */
	isExtraPassDrawn(item, pass) {
		if (!item.shader.hasPass(pass)) {
			return false;
		}
		if (pass === ShaderPass.outline) {
			return item.state[DRAW_STATE_HAS_OUTLINE] && item.mesh.outlineVertexArray !== null;
		}
		return false;
	}

	//==============================================================================
	// 재질 추가 패스 하나 그리기. (몸과 같은 묶음, 하나면 그 패스의 그리기, 여럿이면 자동 인스턴싱 한 번)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { string } pass - ShaderPass 의 값.
	 * @param { object } item - 묶음의 첫 것.
	 * @param { number } start - #batchMatrices 의 묶음 자리.
	 * @param { number } count - 묶음의 수.
	 * @param { number } slotIndex - 몸 묶음의 인스턴스 자리. (몸이 올린 행렬을 그대로 쓴다)
	 * @private
	 */
	drawExtraPass(renderer, pass, item, start, count, slotIndex) {
		renderer.setDrawEntryHint(item.options, item.entry);
		if (pass === ShaderPass.outline) {
			if (count === 1) {
				renderer.drawMeshOutline(item.mesh, item.modelMatrix, item.options);
			}
			else {
				renderer.drawMeshBatch(item.mesh, this.#batchMatrices, start, count, item.options, DRAW_PART_OUTLINE, slotIndex);
			}
		}
	}

	//==============================================================================
	// 정렬한 불투명한 것 읽기. (그리기 차례 값, 셰이더, 재질, 모형, 바탕색 텍스처의 차례, 같으면 담은 차례, 담은 것이 그대로면 앞서 만든 것을 쓴다)
	// - 그리기 차례 값은 재질이 정한 값, 정하지 않았으면 불투명한 것 2000, 알파 시험(alphaCutoff 를 준 것)과 디졸브를 켠 것 2450 이다. (readItemRenderQueue)
	//   그래서 알파 시험은 순 불투명한 것을 다 그린 뒤에 같은 열쇠 차례로 그린다. (유니티 렌더 큐 AlphaTest 2450 이 Geometry 2000 다음인 꼴, 버리기 문이 있는 몸이 앞을 가려 이른 깊이 시험을 놓치지 않게)
	//==============================================================================
	/**
	 * @returns { Array<object> } 불투명한 것의 목록. (고치지 않는다)
	 * @private
	 */
	readOpaqueItemList() {
		if (this.#opaqueItemList !== null) {
			return this.#opaqueItemList;
		}
		// 담은 차례의 불투명한 것. (칸에 차례로 쓰고 길이는 다를 때만 맞춘다, 길이를 0 으로 줄이면 V8 이 칸을 놓아 프레임마다 다시 잡는다)
		const scratch = this.#opaqueScratch;
		const itemList = this.#itemList;
		let count = 0;
		for (let index = 0; index < this.#itemCount; ++index) {
			const item = itemList[index];
			if (!item.isTransparent && !item.isAfterPostProcess) {
				scratch[count] = item;
				count += 1;
			}
		}
		setListLength(scratch, count);
		// 열쇠가 앞의 정렬과 모두 같으면 (게임이 프레임마다 같은 것을 같은 차례로 담으면) 앞의 차례를 그대로 쓴다.
		let keys = this.#sortKeys;
		let isSame = count === this.#sortCount;
		if (keys.length < count * SORT_KEY_COUNT) {
			keys = new System.Int32Array(count * SORT_KEY_COUNT);
			this.#sortKeys = keys;
			this.#sortOrder = new System.Int32Array(count);
			isSame = false;
		}
		for (let index = 0; index < count; ++index) {
			const item = scratch[index];
			const shaderId = readSortId(item.shader);
			const materialId = readSortId(item.state[DRAW_STATE_MATERIAL]);
			const meshId = readSortId(item.mesh);
			const textureId = readSortId(item.state[DRAW_STATE_BASE_COLOR_TEXTURE]);
			const blockId = readSortId(item.materialBlock);
			const offset = index * SORT_KEY_COUNT;
			if (keys[offset] !== item.renderQueue || keys[offset + 1] !== shaderId || keys[offset + 2] !== materialId || keys[offset + 3] !== meshId || keys[offset + 4] !== textureId || keys[offset + 5] !== blockId) {
				keys[offset] = item.renderQueue;
				keys[offset + 1] = shaderId;
				keys[offset + 2] = materialId;
				keys[offset + 3] = meshId;
				keys[offset + 4] = textureId;
				keys[offset + 5] = blockId;
				isSame = false;
			}
		}
		const order = this.#sortOrder;
		if (!isSame) {
			const indexList = this.#sortIndexList;
			for (let index = 0; index < count; ++index) {
				indexList[index] = index;
			}
			setListLength(indexList, count);
			indexList.sort((index, other) => {
				const offset = index * SORT_KEY_COUNT;
				const otherOffset = other * SORT_KEY_COUNT;
				for (let keyIndex = 0; keyIndex < SORT_KEY_COUNT; ++keyIndex) {
					const difference = keys[offset + keyIndex] - keys[otherOffset + keyIndex];
					if (difference !== 0) {
						return difference;
					}
				}
				return index - other;
			});
			order.set(indexList);
			this.#sortCount = count;
		}
		const opaqueItemList = this.#opaqueStorage;
		for (let index = 0; index < count; ++index) {
			opaqueItemList[index] = scratch[order[index]];
		}
		setListLength(opaqueItemList, count);
		this.#opaqueItemList = opaqueItemList;
		return opaqueItemList;
	}

	//==============================================================================
	// 자동 인스턴싱으로 묶을 것 모으기. (item 뒤에 이어진 같은 것의 행렬을 #batchMatrices 에 더한다, 화면 밖인 것은 drawItem 이 걸러 센다)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { Array<object> } itemList - 정렬한 담은 것 목록.
	 * @param { number } itemIndex - item 다음 자리.
	 * @param { object } item - 묶음의 첫 것. (보통 모형 하나, 걸러 그릴 것)
	 * @returns { number } 묶지 않은 첫 자리.
	 * @private
	 */
	collectBatch(renderer, itemList, itemIndex, item) {
		// 뼈대를 주지 않은 드로어블은 모형이 없이 메시만 담은 것이라 하나씩 그린다.
		if (item.materialBlock === null || (item.mesh.vertexBuffer === null && item.state[DRAW_STATE_JOINT_MATRICES] === null)) {
			return itemIndex;
		}
		let probeKey = null; // 받는 프로브의 열쇠. (묶을 것이 처음 나올 때 읽는다, 0 은 프로브를 받지 않는 그리기라 견주지 않고, 0 보다 작으면 묶지 않는다)
		while (itemIndex < itemList.length) {
			const other = itemList[itemIndex];
			if (!isBatchableItem(item, other)) {
				break;
			}
			// 라이트맵은 물체마다 아틀라스 안 자리가 다르다. (열쇠는 첫 것만 읽으므로 라이트맵이 갈리는 것은 여기서 가른다)
			if (!renderer.isShadowPass() && (other.options.lightmapIndex ?? -1) !== (item.options.lightmapIndex ?? -1)) {
				break;
			}
			probeKey = probeKey === null ? renderer.readProbeBatchKey(item) : probeKey;
			if (probeKey < 0 || (probeKey !== 0 && renderer.readProbeBatchKey(other) !== probeKey)) {
				break;
			}
			itemIndex += 1;
			if (other.state[DRAW_STATE_IS_CULLED] && !renderer.isDrawVisible(other.mesh, other.modelMatrix, other.options)) {
				this.drawItem(renderer, other, other.options);
				continue;
			}
			this.pushBatchMatrix(other.modelMatrix);
		}
		return itemIndex;
	}

	//==============================================================================
	// 그림자 드리우개 목록 그리기. (이어진 같은 것은 자동 인스턴싱으로 한 번에, 나머지는 drawItem)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer. (그림자 패스 안)
	 * @param { Array<object> } casterList - 정렬한 드리우개 목록.
	 * @private
	 */
	drawCasterList(renderer, casterList) {
		const batchMatrices = this.#batchMatrices;
		let itemIndex = 0;
		let slotIndex = 0;
		while (itemIndex < casterList.length) {
			const item = casterList[itemIndex];
			itemIndex += 1;
			if (item.modelMatrix === null || (item.state[DRAW_STATE_IS_CULLED] && !renderer.isDrawVisible(item.mesh, item.modelMatrix, item.options))) {
				this.drawItem(renderer, item, item.options);
				continue;
			}
			this.#batchMatrixCount = 0;
			this.pushBatchMatrix(item.modelMatrix);
			itemIndex = this.collectBatch(renderer, casterList, itemIndex, item);
			if (this.#batchMatrixCount === 1) {
				this.drawItem(renderer, item, item.options);
			}
			else {
				renderer.setDrawEntryHint(item.options, item.entry);
				renderer.drawMeshBatch(item.mesh, batchMatrices, 0, this.#batchMatrixCount, item.options, DRAW_PART_ALL, slotIndex);
				slotIndex += 1;
			}
		}
		this.#batchMatrixCount = 0;
	}

	//==============================================================================
	// 자동 인스턴싱 행렬 하나 더하기. (#batchMatrices 의 쓴 수 자리에, 배열 길이를 줄이지 않는다)
	//==============================================================================
	/**
	 * @param { Matrix4 } matrix - 모형 행렬.
	 * @private
	 */
	pushBatchMatrix(matrix) {
		this.#batchMatrices[this.#batchMatrixCount] = matrix;
		this.#batchMatrixCount += 1;
	}

	//==============================================================================
	// 하나 그리기. (모형 하나는 drawMesh, 인스턴스 묶음은 drawMeshInstanced, 인스턴스 버퍼는 drawMeshInstanceBuffer)
	//==============================================================================
	/**
	 * @param { object } renderer - ToonRenderer.
	 * @param { object } item - 담은 것 하나.
	 * @param { object } options - 이번에 쓸 그리기 꼴.
	 */
	drawItem(renderer, item, options) {
		renderer.setDrawEntryHint(options, item.entry);
		if (item.instanceBuffer !== null) {
			renderer.drawMeshInstanceBuffer(item.mesh, item.instanceBuffer, item.instanceCount, options);
		}
		else if (item.instances !== null) {
			renderer.drawMeshInstanced(item.mesh, item.instances, options);
		}
		else {
			renderer.drawMesh(item.mesh, item.modelMatrix, options);
		}
	}
}

//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { ColorSpace } from "../../core/graphic/colorspace.js";
import { ToonMatcapBlend, ToonOutlineBaseColorMode, ToonShadeColorBlend } from "./toonmaterial.js";

/**
 * @example <caption>옮기지 못한 칸이 있는 재질 찾기</caption>
 * import { readGlbArrays } from "./vanilla.js";
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer, null, undefined, { isMtoonFollowed: true });
 * for (const materialRange of arrays.materialRanges) {
 * 	if (materialRange.mtoon !== null && materialRange.mtoon.unsupportedList.length > 0) {
 * 		console.log(materialRange.name, materialRange.mtoon.unsupportedList.join(", "));
 * 	}
 * }
 */


//==============================================================================
// VRM 의 툰 재질(MToon)을 툰 렌더러의 값으로 옮기는 셈. (GL 을 쓰지 않는다, 텍스처와 빛 묶음은 MtoonMaterialSet 이 짓는다)
// - VRM 1.0 은 재질의 VRMC_materials_mtoon 확장이다. (https://github.com/vrm-c/vrm-specification/tree/master/specification/VRMC_materials_mtoon-1.0)
// - VRM 0.x 는 루트의 extensions.VRM.materialProperties 이고 같은 차례의 재질을 덮는다. (https://github.com/vrm-c/vrm-specification/tree/master/specification/0.0)
//   0.x 명세는 칸의 이름과 자료형만 정하고 값의 뜻을 적지 않는다. 띠의 두 끝(shadeShift 와 mix(1, shadeShift, shadeToony))이 같아지게 1.0 의 값으로 바꾼 뒤 한 길로 옮긴다.
// - 그늘 띠: 명세의 s = linearstep(-1 + toony, 1 - toony, dot(N, L) + shift) 는 반 램버트 자리 x = dot x 0.5 + 0.5 에서
//   자리 1 - toony / 2, 부드러움 1 - toony 인 램프 칸과 같다. shift 는 shadeOffset 에 반으로 넣는다. (그림자는 옮긴 뒤의 x 에 곱해져 늘 그늘로 들어간다)
// - 그늘 색: 바탕과 그늘이 같은 그림이면 램프의 바닥 칸을 그늘 색 / 바탕색으로 두어 명세와 같은 색이다. 그림이 다르면 그늘 색을 곱한 그늘 색 텍스처(replace)로 옮긴다.
//   램프의 바닥 칸이 흰색이면 밝기 단계를 가를 수 없어 휘도를 SHADE_LUMINANCE_LIMIT 로 막는다. (그늘 색이 바탕색과 같은 재질의 그늘이 2% 어둡다)
// - 옮기지 못하는 칸은 서술의 unsupportedList 에 이름으로 남긴다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
/**
 * MToon 바깥선 굵기의 단위. (materialRange.mtoon 의 outlineWidthMode)
 * @enum { string }
 * @example <caption>화면 비율 굵기를 쓰는 재질이 있는지 보기</caption>
 * import { readGlbArrays, MtoonOutlineWidthMode } from "./vanilla.js";
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/fox.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer, null, undefined, { isMtoonFollowed: true });
 * const isScreenOutlined = arrays.materialRanges.some((materialRange) => materialRange.mtoon !== null && materialRange.mtoon.outlineWidthMode === MtoonOutlineWidthMode.screenCoordinates);
 * console.log(isScreenOutlined);
 */
export const MtoonOutlineWidthMode = System.Object.freeze({
	none: "none", // 바깥선 없음.
	worldCoordinates: "worldCoordinates", // 미터.
	screenCoordinates: "screenCoordinates", // 화면 높이에 대한 비율.
});

const MTOON_EXTENSION_NAME = "VRMC_materials_mtoon";
const TEXTURE_TRANSFORM_EXTENSION_NAME = "KHR_texture_transform";
const LEGACY_MTOON_SHADER_NAME = "VRM/MToon"; // VRM 0.x 의 materialProperties.shader.
const SHADE_LUMINANCE_LIMIT = 0.98; // 램프 바닥 칸의 휘도 한도. (맨 위 칸 1 과 갈라야 채움 빛과 점광의 밝기 단계가 선다)
const COLOR_EPSILON = 0.0001; // 이보다 작은 색 성분은 0 으로 본다.
const MINIMUM_RIM_POWER = 0.00001; // 림 거듭제곱의 바닥. (명세의 max(power, 0.00001))
const CLAMP_TO_EDGE = 33071; // glTF 샘플러의 wrapS.
const NEAREST = 9728; // glTF 샘플러의 magFilter.
const WRITTEN_TRANSPARENT_QUEUE = 2501; // 깊이를 쓰는 비치는 재질의 그리기 차례. (깊이를 쓰지 않는 것 3000 - 9 보다 먼저)
const TRANSPARENT_QUEUE = 3000; // 비치는 재질의 그리기 차례.
const RENDER_QUEUE_OFFSET_LIMIT = 9; // renderQueueOffsetNumber 의 크기 한도.
const LEGACY_OUTLINE_WIDTH_SCALE = 0.01; // VRM 0.x 의 굵기(센티미터)를 미터로.
const LEGACY_SCREEN_OUTLINE_WIDTH_SCALE = 0.005; // VRM 0.x 의 화면 굵기(화면 높이 반의 백분율)를 화면 높이의 비율로.


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 수 읽기. (유한한 수가 아니면 기본값)
//==============================================================================
function readNumber(value, defaultValue) {
	return typeof value === "number" && System.Number.isFinite(value) ? value : defaultValue;
}

//==============================================================================
// 색 셋 읽기. (배열이 아니면 기본값, 넷째부터는 버린다)
//==============================================================================
function readColor(value, defaultValue) {
	if (!System.Array.isArray(value)) {
		return defaultValue.slice();
	}
	return [0, 1, 2].map((channelIndex) => {
		return readNumber(value[channelIndex], defaultValue[channelIndex]);
	});
}

//==============================================================================
// 0 ~ 1 로 막기.
//==============================================================================
function clampUnit(value) {
	return System.Math.max(0, System.Math.min(1, value));
}

//==============================================================================
// 색에 0 이 아닌 성분이 있는지.
//==============================================================================
function isColorGiven(color) {
	return color[0] > 0 || color[1] > 0 || color[2] > 0;
}

//==============================================================================
// 선형 색 성분 하나를 sRGB 로. (감마 색 공간은 pow 1 / 2.2, 선형 색 공간은 sRGB 표준 곡선, 셰이더가 푸는 곡선의 역)
//==============================================================================
function encodeColorValue(value, colorSpace) {
	const positiveValue = System.Math.max(0, value);
	if (colorSpace === ColorSpace.linear) {
		return positiveValue <= 0.0031308 ? positiveValue * 12.92 : 1.055 * System.Math.pow(positiveValue, 1 / 2.4) - 0.055;
	}
	return System.Math.pow(positiveValue, 1 / 2.2);
}

//==============================================================================
// sRGB 색 성분 하나를 선형으로. (encodeColorValue 의 역)
//==============================================================================
function decodeColorValue(value, colorSpace) {
	if (colorSpace === ColorSpace.linear) {
		return value <= 0.04045 ? value / 12.92 : System.Math.pow((value + 0.055) / 1.055, 2.4);
	}
	return System.Math.pow(value, 2.2);
}

//==============================================================================
// 선형 색 셋을 그리기 꼴의 sRGB 로.
//==============================================================================
/**
 * @param { Array<number> } color - 선형 [r, g, b].
 * @param { string } colorSpace - 색 공간. (ColorSpace)
 * @returns { Array<number> } sRGB [r, g, b].
 * @private
 */
export function encodeMtoonColor(color, colorSpace) {
	return [encodeColorValue(color[0], colorSpace), encodeColorValue(color[1], colorSpace), encodeColorValue(color[2], colorSpace)];
}

//==============================================================================
// 텍스처 정보의 UV 옮김. ({ texCoord, offset, rotation, scale }, KHR_texture_transform 이 없으면 단위)
//==============================================================================
function readTextureTransform(textureInfo) {
	const extensions = textureInfo.extensions !== undefined && textureInfo.extensions !== null ? textureInfo.extensions : {};
	const transform = extensions[TEXTURE_TRANSFORM_EXTENSION_NAME] !== undefined ? extensions[TEXTURE_TRANSFORM_EXTENSION_NAME] : {};
	const texCoord = readNumber(textureInfo.texCoord, 0);
	return {
		texCoord: readNumber(transform.texCoord, texCoord),
		offset: System.Array.isArray(transform.offset) ? transform.offset : [0, 0],
		rotation: readNumber(transform.rotation, 0),
		scale: System.Array.isArray(transform.scale) ? transform.scale : [1, 1],
	};
}

//==============================================================================
// 두 UV 옮김이 같은지.
//==============================================================================
function isSameTransform(transform, otherTransform) {
	return transform.texCoord === otherTransform.texCoord && transform.rotation === otherTransform.rotation && [0, 1].every((axis) => {
		return transform.offset[axis] === otherTransform.offset[axis] && transform.scale[axis] === otherTransform.scale[axis];
	});
}

//==============================================================================
// 텍스처 정보를 그림 차례와 샘플러로 풀기. (그림이 없으면 null)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { object | undefined } textureInfo - { index, texCoord, extensions }.
 * @returns { object | null } { imageIndex, isRepeated, isFiltered }.
 */
function readTexture(json, textureInfo) {
	if (textureInfo === undefined || textureInfo === null || typeof textureInfo.index !== "number" || json.textures === undefined) {
		return null;
	}
	const texture = json.textures[textureInfo.index];
	if (texture === undefined || typeof texture.source !== "number") {
		return null;
	}
	const sampler = typeof texture.sampler === "number" && json.samplers !== undefined && json.samplers[texture.sampler] !== undefined ? json.samplers[texture.sampler] : {};
	return { imageIndex: texture.source, isRepeated: sampler.wrapS !== CLAMP_TO_EDGE, isFiltered: sampler.magFilter !== NEAREST };
}

//==============================================================================
// VRM 0.x 의 재질 서술 하나를 1.0 꼴의 glTF 재질로.
// - 바탕색, 빛남, 노멀 맵, 면은 glTF 재질의 칸이 있으면 그것이다. (0.x 도 .glb 로 읽히게 glTF 재질을 같이 둔다) 없으면 서술의 칸이다.
// - 서술의 색은 sRGB, 빛남은 선형이다. 텍스처의 UV 옮김은 모든 텍스처가 바탕 텍스처의 것을 같이 쓴다.
// - 1.0 에 없는 빛 색 줄이기(_LightColorAttenuation)와 그림자 받기(_ReceiveShadowRate)는 확장 안의 제 이름 칸으로 넘긴다.
//==============================================================================
/**
 * @param { object } material - 같은 차례의 glTF 재질.
 * @param { object } properties - materialProperties 의 원소. ({ shader, renderQueue, floatProperties, vectorProperties, textureProperties })
 * @returns { object } VRMC_materials_mtoon 확장을 단 glTF 재질.
 */
function convertLegacyMaterial(material, properties) {
	const numbers = properties.floatProperties !== undefined ? properties.floatProperties : {};
	const vectors = properties.vectorProperties !== undefined ? properties.vectorProperties : {};
	const textures = properties.textureProperties !== undefined ? properties.textureProperties : {};
	const pbrMetallicRoughness = material.pbrMetallicRoughness !== undefined ? material.pbrMetallicRoughness : {};
	const createTextureInfo = (index) => {
		return typeof index === "number" ? { index: index } : undefined;
	};
	const baseColorTexture = pbrMetallicRoughness.baseColorTexture !== undefined ? pbrMetallicRoughness.baseColorTexture : createTextureInfo(textures._MainTex);
	const readTextureInfo = (name) => {
		const textureInfo = createTextureInfo(textures[name]);
		return textureInfo !== undefined && baseColorTexture !== undefined ? System.Object.assign({}, baseColorTexture, textureInfo) : textureInfo;
	};
	const readLinearColor = (name, defaultValue) => {
		if (!System.Array.isArray(vectors[name])) {
			return defaultValue;
		}
		return readColor(vectors[name], [0, 0, 0]).map((value) => {
			return decodeColorValue(value, ColorSpace.linear);
		});
	};
	const mainColor = readLinearColor("_Color", [1, 1, 1]);
	const mainAlpha = System.Array.isArray(vectors._Color) ? readNumber(vectors._Color[3], 1) : 1;
	const convertedMaterial = System.Object.assign({}, material);
	convertedMaterial.pbrMetallicRoughness = System.Object.assign({}, pbrMetallicRoughness, {
		baseColorFactor: pbrMetallicRoughness.baseColorFactor !== undefined ? pbrMetallicRoughness.baseColorFactor : [mainColor[0], mainColor[1], mainColor[2], mainAlpha],
	});
	if (baseColorTexture !== undefined) {
		convertedMaterial.pbrMetallicRoughness.baseColorTexture = baseColorTexture;
	}
	if (material.emissiveFactor === undefined) {
		convertedMaterial.emissiveFactor = readColor(vectors._EmissionColor, [0, 0, 0]);
	}
	if (material.emissiveTexture === undefined) {
		convertedMaterial.emissiveTexture = readTextureInfo("_EmissionMap");
	}
	if (material.normalTexture === undefined && textures._BumpMap !== undefined) {
		convertedMaterial.normalTexture = System.Object.assign(readTextureInfo("_BumpMap"), { scale: readNumber(numbers._BumpScale, 1) });
	}
	if (material.doubleSided === undefined) {
		convertedMaterial.doubleSided = numbers._CullMode === 0;
	}
	if (material.alphaCutoff === undefined) {
		convertedMaterial.alphaCutoff = readNumber(numbers._Cutoff, 0.5);
	}
	// 섞기. (0 불투명, 1 알파 시험, 2 비침, 3 깊이를 쓰는 비침)
	const alphaModeList = ["OPAQUE", "MASK", "BLEND", "BLEND"];
	if (alphaModeList[numbers._BlendMode] !== undefined) {
		convertedMaterial.alphaMode = alphaModeList[numbers._BlendMode];
	}
	const isDepthWritten = numbers._BlendMode === 3;
	const shadeShift = readNumber(numbers._ShadeShift, 0);
	const shadeToony = clampUnit(readNumber(numbers._ShadeToony, 0.9));
	// 띠의 두 끝(dot(N, L))을 1.0 의 -1 + toony - shift 와 1 - toony - shift 로 놓고 푼 것이다.
	const rampStart = shadeShift;
	const rampEnd = 1 + (shadeShift - 1) * shadeToony;
	const outlineWidthModeList = [MtoonOutlineWidthMode.none, MtoonOutlineWidthMode.worldCoordinates, MtoonOutlineWidthMode.screenCoordinates];
	const outlineWidthMode = outlineWidthModeList[numbers._OutlineWidthMode] !== undefined ? outlineWidthModeList[numbers._OutlineWidthMode] : MtoonOutlineWidthMode.none;
	const outlineWidthScale = outlineWidthMode === MtoonOutlineWidthMode.screenCoordinates ? LEGACY_SCREEN_OUTLINE_WIDTH_SCALE : LEGACY_OUTLINE_WIDTH_SCALE;
	const extension = {
		specVersion: "0.x",
		transparentWithZWrite: isDepthWritten,
		renderQueueOffsetNumber: readNumber(properties.renderQueue, 0) - (isDepthWritten ? WRITTEN_TRANSPARENT_QUEUE : TRANSPARENT_QUEUE),
		shadeColorFactor: readLinearColor("_ShadeColor", undefined),
		shadeMultiplyTexture: readTextureInfo("_ShadeTexture"),
		shadingShiftFactor: -(rampStart + rampEnd) / 2,
		shadingToonyFactor: 1 - (rampEnd - rampStart) / 2,
		giEqualizationFactor: 1 - clampUnit(readNumber(numbers._IndirectLightIntensity, 0.1)),
		matcapTexture: readTextureInfo("_SphereAdd"),
		parametricRimColorFactor: readLinearColor("_RimColor", undefined),
		rimMultiplyTexture: readTextureInfo("_RimTexture"),
		rimLightingMixFactor: numbers._RimLightingMix,
		parametricRimFresnelPowerFactor: numbers._RimFresnelPower,
		parametricRimLiftFactor: numbers._RimLift,
		outlineWidthMode: outlineWidthMode,
		outlineWidthFactor: readNumber(numbers._OutlineWidth, 0) * outlineWidthScale,
		outlineWidthMultiplyTexture: readTextureInfo("_OutlineWidthTexture"),
		outlineColorFactor: readLinearColor("_OutlineColor", undefined),
		outlineLightingMixFactor: numbers._OutlineColorMode === 1 ? readNumber(numbers._OutlineLightingMix, 1) : 0,
		uvAnimationMaskTexture: readTextureInfo("_UvAnimMaskTexture"),
		uvAnimationScrollXSpeedFactor: numbers._UvAnimScrollX,
		uvAnimationScrollYSpeedFactor: -readNumber(numbers._UvAnimScrollY, 0), // 0.x 의 V 는 위로 자란다.
		uvAnimationRotationSpeedFactor: numbers._UvAnimRotation, // 엔진에 없는 칸이라 0 이 아닌지만 본다. (단위를 맞추지 않는다)
		lightColorAttenuationFactor: numbers._LightColorAttenuation,
		receivesShadow: numbers._ReceiveShadowRate !== 0,
	};
	convertedMaterial.extensions = System.Object.assign({}, material.extensions, { [MTOON_EXTENSION_NAME]: extension });
	return convertedMaterial;
}

//==============================================================================
// GLB 의 재질 목록에서 VRM 0.x 의 MToon 을 1.0 꼴로 바꾼 목록. (1.0 확장이 있는 재질과 MToon 이 아닌 재질은 그대로)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @returns { Array<object> } 재질 목록. (같은 차례)
 * @private
 */
export function readMtoonMaterials(json) {
	const materials = System.Array.isArray(json.materials) ? json.materials : [];
	const legacyExtension = json.extensions !== undefined && json.extensions !== null ? json.extensions.VRM : undefined;
	const propertiesList = legacyExtension !== undefined && System.Array.isArray(legacyExtension.materialProperties) ? legacyExtension.materialProperties : [];
	return materials.map((material, materialIndex) => {
		const properties = propertiesList[materialIndex];
		const isConverted = material.extensions !== undefined && material.extensions[MTOON_EXTENSION_NAME] !== undefined;
		if (isConverted || properties === undefined || properties.shader !== LEGACY_MTOON_SHADER_NAME) {
			return material;
		}
		return convertLegacyMaterial(material, properties);
	});
}

//==============================================================================
// glTF 재질의 MToon 읽기. (확장이 없으면 null, 없는 칸은 명세의 기본값)
// - shadeColorFactor 의 기본값은 명세의 글([0, 0, 0])과 스키마([1, 1, 1])가 다르다. 글을 따른다.
// - 텍스처는 모두 한 UV 를 읽는다. uvTextureInfo 가 그 UV 를 정하는 텍스처이고, 옮김이 다른 텍스처는 unsupportedList 에 남긴다. (매트캡은 노멀로 읽어 상관없다)
//==============================================================================
/**
 * @param { object } json - glTF 의 JSON 덩어리.
 * @param { object } material - glTF 재질. (readMtoonMaterials 를 거친 것)
 * @returns { object | null } MToon 서술. (칸 이름은 명세와 같다, 텍스처는 { imageIndex, isRepeated, isFiltered } 나 null)
 * @private
 */
export function readMtoonDescription(json, material) {
	const extension = material.extensions !== undefined && material.extensions !== null ? material.extensions[MTOON_EXTENSION_NAME] : undefined;
	if (extension === undefined || extension === null) {
		return null;
	}
	const pbrMetallicRoughness = material.pbrMetallicRoughness !== undefined ? material.pbrMetallicRoughness : {};
	const baseColorFactor = readColor(pbrMetallicRoughness.baseColorFactor, [1, 1, 1]);
	const textureInfoTable = {
		baseColorTexture: pbrMetallicRoughness.baseColorTexture,
		shadeMultiplyTexture: extension.shadeMultiplyTexture,
		emissiveTexture: material.emissiveTexture,
		normalTexture: material.normalTexture,
		shadingShiftTexture: extension.shadingShiftTexture,
		rimMultiplyTexture: extension.rimMultiplyTexture,
		outlineWidthMultiplyTexture: extension.outlineWidthMultiplyTexture,
	};
	const description = {
		specVersion: typeof extension.specVersion === "string" ? extension.specVersion : "1.0",
		baseColorFactor: baseColorFactor,
		transparentWithZWrite: extension.transparentWithZWrite === true,
		renderQueueOffsetNumber: System.Math.round(readNumber(extension.renderQueueOffsetNumber, 0)),
		shadeColorFactor: readColor(extension.shadeColorFactor, [0, 0, 0]),
		shadingShiftFactor: readNumber(extension.shadingShiftFactor, 0),
		shadingShiftTextureScale: extension.shadingShiftTexture !== undefined ? readNumber(extension.shadingShiftTexture.scale, 1) : 1,
		shadingToonyFactor: clampUnit(readNumber(extension.shadingToonyFactor, 0.9)),
		giEqualizationFactor: clampUnit(readNumber(extension.giEqualizationFactor, 0.9)),
		emissiveFactor: readColor(material.emissiveFactor, [0, 0, 0]),
		normalTextureScale: material.normalTexture !== undefined ? readNumber(material.normalTexture.scale, 1) : 1,
		matcapFactor: readColor(extension.matcapFactor, [1, 1, 1]),
		matcapTexture: readTexture(json, extension.matcapTexture),
		parametricRimColorFactor: readColor(extension.parametricRimColorFactor, [0, 0, 0]),
		parametricRimFresnelPowerFactor: readNumber(extension.parametricRimFresnelPowerFactor, 5),
		parametricRimLiftFactor: readNumber(extension.parametricRimLiftFactor, 0),
		rimLightingMixFactor: clampUnit(readNumber(extension.rimLightingMixFactor, 1)),
		outlineWidthMode: MtoonOutlineWidthMode[extension.outlineWidthMode] !== undefined ? extension.outlineWidthMode : MtoonOutlineWidthMode.none,
		outlineWidthFactor: System.Math.max(0, readNumber(extension.outlineWidthFactor, 0)),
		outlineColorFactor: readColor(extension.outlineColorFactor, [0, 0, 0]),
		outlineLightingMixFactor: clampUnit(readNumber(extension.outlineLightingMixFactor, 1)),
		uvAnimationScrollXSpeedFactor: readNumber(extension.uvAnimationScrollXSpeedFactor, 0),
		uvAnimationScrollYSpeedFactor: readNumber(extension.uvAnimationScrollYSpeedFactor, 0),
		uvAnimationRotationSpeedFactor: readNumber(extension.uvAnimationRotationSpeedFactor, 0),
		lightColorAttenuationFactor: clampUnit(readNumber(extension.lightColorAttenuationFactor, 0)),
		receivesShadow: extension.receivesShadow !== false,
		uvTextureInfo: null,
		uvScrollSpeed: [0, 0],
		unsupportedList: [],
	};
	let uvTransform = null;
	for (const [name, textureInfo] of System.Object.entries(textureInfoTable)) {
		const texture = readTexture(json, textureInfo);
		description[name] = texture;
		if (texture === null) {
			continue;
		}
		const transform = readTextureTransform(textureInfo);
		if (uvTransform === null) {
			uvTransform = transform;
			description.uvTextureInfo = textureInfo;
		}
		if (transform.texCoord !== 0) {
			description.unsupportedList.push(name + ".texCoord");
		}
		else if (!isSameTransform(transform, uvTransform)) {
			description.unsupportedList.push(name + "." + TEXTURE_TRANSFORM_EXTENSION_NAME);
		}
	}
	// 흐름은 KHR_texture_transform 보다 먼저 걸린다. 꼭짓점 UV 에는 그 옮김이 이미 구워져 있어 같은 돌림과 배를 건 만큼 옮긴다.
	const isScrolled = description.uvAnimationScrollXSpeedFactor !== 0 || description.uvAnimationScrollYSpeedFactor !== 0;
	const isRotated = description.uvAnimationRotationSpeedFactor !== 0;
	const isAnimationMasked = readTexture(json, extension.uvAnimationMaskTexture) !== null && (isScrolled || isRotated);
	if (isAnimationMasked) {
		description.unsupportedList.push("uvAnimationMaskTexture");
	}
	else if (isScrolled) {
		const transform = uvTransform !== null ? uvTransform : readTextureTransform({});
		const scaledU = description.uvAnimationScrollXSpeedFactor * transform.scale[0];
		const scaledV = description.uvAnimationScrollYSpeedFactor * transform.scale[1];
		const cosine = System.Math.cos(transform.rotation);
		const sine = System.Math.sin(transform.rotation);
		description.uvScrollSpeed = [cosine * scaledU - sine * scaledV, sine * scaledU + cosine * scaledV];
	}
	if (isRotated) {
		description.unsupportedList.push("uvAnimationRotationSpeedFactor");
	}
	if (description.parametricRimLiftFactor !== 0 && isColorGiven(description.parametricRimColorFactor)) {
		description.unsupportedList.push("parametricRimLiftFactor");
	}
	return description;
}

//==============================================================================
// 그늘 색을 옮길 길. (램프의 바닥 칸과, 그늘 색 텍스처를 쓸지와 그 텍스처에 곱할 색)
// - 바탕과 그늘이 같은 그림(둘 다 없는 것도)이면 바닥 칸이 그늘 색 / 바탕색이다. 그늘이 바탕보다 밝으면 램프로 낼 수 없어 텍스처로 간다.
//==============================================================================
/**
 * @param { object } description - readMtoonDescription 의 서술.
 * @returns { { rampColor: Array<number>, isTextureUsed: boolean, textureFactor: Array<number> } } 선형 색.
 * @private
 */
export function resolveMtoonShade(description) {
	const baseColor = description.baseColorFactor;
	const shadeColor = description.shadeColorFactor;
	const baseImageIndex = description.baseColorTexture !== null ? description.baseColorTexture.imageIndex : -1;
	const shadeImageIndex = description.shadeMultiplyTexture !== null ? description.shadeMultiplyTexture.imageIndex : -1;
	if (baseImageIndex === shadeImageIndex) {
		const ratio = [0, 1, 2].map((channelIndex) => {
			if (shadeColor[channelIndex] < COLOR_EPSILON) {
				return 0;
			}
			return baseColor[channelIndex] < COLOR_EPSILON ? System.Infinity : shadeColor[channelIndex] / baseColor[channelIndex];
		});
		const luminance = ratio[0] * 0.2126 + ratio[1] * 0.7152 + ratio[2] * 0.0722;
		if (luminance <= 1 + COLOR_EPSILON) {
			const scale = luminance > SHADE_LUMINANCE_LIMIT ? SHADE_LUMINANCE_LIMIT / luminance : 1;
			return { rampColor: ratio.map((value) => value * scale), isTextureUsed: false, textureFactor: [1, 1, 1] };
		}
	}
	return {
		rampColor: [SHADE_LUMINANCE_LIMIT, SHADE_LUMINANCE_LIMIT, SHADE_LUMINANCE_LIMIT],
		isTextureUsed: true,
		textureFactor: shadeColor.map((value) => clampUnit(value / SHADE_LUMINANCE_LIMIT)),
	};
}

//==============================================================================
// MToon 을 툰 빛 반응에 걸기. (그늘 램프, 림 빛, 색마다의 빛 색 쓰기)
//==============================================================================
/**
 * @param { ToonLightResponse } lightResponse - 고칠 빛 반응.
 * @param { object } description - readMtoonDescription 의 서술.
 * @private
 */
export function applyMtoonLightResponse(lightResponse, description) {
	const toony = description.shadingToonyFactor;
	const shade = resolveMtoonShade(description);
	lightResponse.setShadeRamp([0, 1 - toony / 2], [shade.rampColor, [1, 1, 1]], [0, 1 - toony], true);
	const rimColor = description.parametricRimColorFactor;
	const rimPower = isColorGiven(rimColor) ? System.Math.max(description.parametricRimFresnelPowerFactor, MINIMUM_RIM_POWER) : 0;
	lightResponse.setRimLight(rimColor, rimPower, 1, 0);
	const colorUsage = 1 - description.lightColorAttenuationFactor;
	lightResponse.setLightColorUsage({ base: colorUsage, shade: colorUsage, rim: description.rimLightingMixFactor, matcap: description.rimLightingMixFactor, outline: description.outlineLightingMixFactor });
}

//==============================================================================
// 바탕빛 고르기. (하늘색과 땅색을 둘의 평균 쪽으로 giEqualizationFactor 만큼, 명세의 uniformedGi)
//==============================================================================
/**
 * @param { LightEnvironment } lightEnvironment - 고칠 장면 빛. (재질이 제 것으로 든 사본)
 * @param { object } description - readMtoonDescription 의 서술.
 * @private
 */
export function applyMtoonAmbientLight(lightEnvironment, description) {
	const factor = description.giEqualizationFactor;
	if (factor === 0) {
		return;
	}
	const skyColor = lightEnvironment.getSkyColor();
	const groundColor = lightEnvironment.getGroundColor();
	const mixToUniform = (color, otherColor) => {
		return color.map((value, channelIndex) => {
			return value + ((value + otherColor[channelIndex]) / 2 - value) * factor;
		});
	};
	const sunDirection = lightEnvironment.getSunDirection();
	const sunColor = lightEnvironment.getSunColor();
	lightEnvironment.setLight(sunDirection, sunColor, mixToUniform(skyColor, groundColor), mixToUniform(groundColor, skyColor));
}

//==============================================================================
// MToon 의 그리기 꼴. (텍스처와 빛 묶음을 뺀 것, 재질 범위의 drawOptions 에 얹는다)
//==============================================================================
/**
 * @param { object } description - readMtoonDescription 의 서술.
 * @param { string } alphaMode - glTF 재질의 alphaMode.
 * @param { string } colorSpace - 색 공간. (ColorSpace)
 * @returns { object } 그리기 꼴. (쓰는 칸만)
 * @private
 */
export function createMtoonDrawOptions(description, alphaMode, colorSpace) {
	const drawOptions = {};
	if (description.shadingShiftFactor !== 0) {
		drawOptions.shadeOffset = description.shadingShiftFactor * 0.5;
	}
	if (description.shadingShiftTexture !== null) {
		drawOptions.shadeGradeStrength = System.Math.abs(description.shadingShiftTextureScale) * 0.5;
	}
	if (resolveMtoonShade(description).isTextureUsed) {
		drawOptions.shadeColorBlend = ToonShadeColorBlend.replace;
	}
	if (isColorGiven(description.emissiveFactor)) {
		drawOptions.emissiveColor = encodeMtoonColor(description.emissiveFactor, colorSpace);
	}
	if (description.normalTexture !== null) {
		drawOptions.normalScale = description.normalTextureScale;
	}
	if (description.matcapTexture !== null) {
		drawOptions.matcapBlend = ToonMatcapBlend.add;
	}
	if (!description.receivesShadow) {
		drawOptions.receivesShadow = false;
	}
	if (alphaMode === "BLEND") {
		const offset = description.renderQueueOffsetNumber;
		if (description.transparentWithZWrite) {
			drawOptions.depthWrite = true;
			drawOptions.renderQueue = WRITTEN_TRANSPARENT_QUEUE + System.Math.max(0, System.Math.min(RENDER_QUEUE_OFFSET_LIMIT, offset));
		}
		else {
			drawOptions.renderQueue = TRANSPARENT_QUEUE + System.Math.max(-RENDER_QUEUE_OFFSET_LIMIT, System.Math.min(0, offset));
		}
	}
	if (isMtoonOutlined(description)) {
		drawOptions.outlineColor = [...encodeMtoonColor(description.outlineColorFactor, colorSpace), 1];
		if (description.outlineLightingMixFactor > 0) {
			drawOptions.outlineBaseColorBlend = description.outlineLightingMixFactor;
			drawOptions.outlineBaseColorMode = ToonOutlineBaseColorMode.multiply;
		}
	}
	return drawOptions;
}

//==============================================================================
// 바깥선을 그리는 MToon 인지.
//==============================================================================
/**
 * @param { object } description - readMtoonDescription 의 서술.
 * @returns { boolean } 굵기 꼴이 있고 굵기가 0 보다 크면 true.
 * @private
 */
export function isMtoonOutlined(description) {
	return description.outlineWidthMode !== MtoonOutlineWidthMode.none && description.outlineWidthFactor > 0;
}

//==============================================================================
// 색 그림에 선형 색을 곱해 굽기. (알파는 그대로)
//==============================================================================
/**
 * @param { object } pixels - { width, height, data: Uint8Array RGBA }.
 * @param { Array<number> } factor - 곱할 선형 [r, g, b].
 * @param { string } colorSpace - 색 공간. (ColorSpace)
 * @returns { object } { width, height, data } 새 그림.
 * @private
 */
export function multiplyMtoonPixels(pixels, factor, colorSpace) {
	const tableList = factor.map((channelFactor) => {
		return System.Uint8Array.from({ length: 256 }, (value, byteValue) => {
			const linearValue = decodeColorValue(byteValue / 255, colorSpace) * channelFactor;
			return System.Math.round(clampUnit(encodeColorValue(linearValue, colorSpace)) * 255);
		});
	});
	const data = new System.Uint8Array(pixels.data);
	for (let offset = 0; offset < data.length; offset += 4) {
		data[offset] = tableList[0][data[offset]];
		data[offset + 1] = tableList[1][data[offset + 1]];
		data[offset + 2] = tableList[2][data[offset + 2]];
	}
	return { width: pixels.width, height: pixels.height, data: data };
}

//==============================================================================
// 바깥선 굵기 그림을 엔진의 채널로. (MToon 은 G, 엔진의 outlineWidthTexture 는 R)
//==============================================================================
/**
 * @param { object } pixels - { width, height, data: Uint8Array RGBA }.
 * @returns { object } { width, height, data } G 를 RGB 에 옮긴 새 그림.
 * @private
 */
export function readMtoonOutlineWidthPixels(pixels) {
	const data = new System.Uint8Array(pixels.data.length);
	for (let offset = 0; offset < data.length; offset += 4) {
		data.fill(pixels.data[offset + 1], offset, offset + 3);
		data[offset + 3] = 255;
	}
	return { width: pixels.width, height: pixels.height, data: data };
}

//==============================================================================
// 그림의 채널 하나를 다른 크기의 화소 자리에서 읽기. (이중 선형, 가장자리 붙임)
//==============================================================================
function samplePixelChannel(pixels, column, row, width, height, channelIndex) {
	const x = System.Math.max(0, System.Math.min(pixels.width - 1, (column + 0.5) * pixels.width / width - 0.5));
	const y = System.Math.max(0, System.Math.min(pixels.height - 1, (row + 0.5) * pixels.height / height - 0.5));
	const left = System.Math.floor(x);
	const top = System.Math.floor(y);
	const right = System.Math.min(pixels.width - 1, left + 1);
	const bottom = System.Math.min(pixels.height - 1, top + 1);
	const readValue = (pixelColumn, pixelRow) => {
		return pixels.data[(pixelRow * pixels.width + pixelColumn) * 4 + channelIndex];
	};
	const topValue = readValue(left, top) + (readValue(right, top) - readValue(left, top)) * (x - left);
	const bottomValue = readValue(left, bottom) + (readValue(right, bottom) - readValue(left, bottom)) * (x - left);
	return topValue + (bottomValue - topValue) * (y - top);
}

//==============================================================================
// 림 곱 그림과 그늘 자리 그림을 마스크 텍스처 한 장으로. (둘 다 없으면 null, 크기는 둘 가운데 큰 쪽)
// - R 은 255, G(림)와 B(매트캡)는 림 곱 색의 선형 휘도, A 는 그늘 경계 옮김이다. (0.5 가 그대로, shadingShiftTexture 의 R 을 배의 부호 쪽으로 반만큼)
//==============================================================================
/**
 * @param { object | null } rimPixels - rimMultiplyTexture 의 그림. (색)
 * @param { object | null } shiftPixels - shadingShiftTexture 의 그림. (자료)
 * @param { number } shiftScale - shadingShiftTexture 의 scale. (부호만 쓴다, 크기는 shadeGradeStrength)
 * @param { string } colorSpace - 색 공간. (ColorSpace)
 * @returns { object | null } { width, height, data } 마스크 그림. (자료)
 * @private
 */
export function packMtoonMaskPixels(rimPixels, shiftPixels, shiftScale, colorSpace) {
	if (rimPixels === null && shiftPixels === null) {
		return null;
	}
	const width = System.Math.max(rimPixels !== null ? rimPixels.width : 1, shiftPixels !== null ? shiftPixels.width : 1);
	const height = System.Math.max(rimPixels !== null ? rimPixels.height : 1, shiftPixels !== null ? shiftPixels.height : 1);
	const data = new System.Uint8Array(width * height * 4).fill(255);
	const shiftSign = shiftScale < 0 ? -1 : 1;
	for (let row = 0; row < height; ++row) {
		for (let column = 0; column < width; ++column) {
			const offset = (row * width + column) * 4;
			if (rimPixels !== null) {
				const [red, green, blue] = [0, 1, 2].map((channelIndex) => {
					return decodeColorValue(samplePixelChannel(rimPixels, column, row, width, height, channelIndex) / 255, colorSpace);
				});
				const luminance = System.Math.round((red * 0.2126 + green * 0.7152 + blue * 0.0722) * 255);
				data[offset + 1] = luminance;
				data[offset + 2] = luminance;
			}
			const shiftValue = shiftPixels !== null ? samplePixelChannel(shiftPixels, column, row, width, height, 0) / 255 : 0;
			data[offset + 3] = System.Math.round((0.5 + shiftSign * shiftValue * 0.5) * 255);
		}
	}
	return { width: width, height: height, data: data };
}

//==============================================================================
// GLB 의 VRM 툰 재질(MToon) 읽기 시험. (node tests/graphics3d/glbmtoon.test.mjs)
// - readOptions.isMtoonFollowed 가 VRMC_materials_mtoon-1.0 의 칸마다 옮긴 값과, 옵션을 켜지 않으면 배열이 바이트까지 그대로인 것을 본다.
// - VRM 0.x 의 materialProperties 는 1.0 의 값으로 바뀐다. 그늘 띠의 두 끝은 0.x 의 shadeShift 와 mix(1, shadeShift, shadeToony) 와 같다.
//==============================================================================
import { readGlbArrays, readGlbNodeArrays } from "../../src/graphics3d/toon/glbmeshreader.js";
import { applyMtoonAmbientLight, applyMtoonLightResponse, multiplyMtoonPixels, packMtoonMaskPixels, readMtoonOutlineWidthPixels, resolveMtoonShade } from "../../src/graphics3d/toon/mtoonmaterial.js";
import { LightEnvironment } from "../../src/graphics3d/lightenvironment.js";
import { ToonLightResponse } from "../../src/graphics3d/toon/toonlightresponse.js";
import { MeshBuilder } from "../../src/graphics3d/toon/meshbuilder.js";
import { ColorSpace } from "../../src/core/graphic/colorspace.js";
import { check, checkEqual, checkJson, checkNear, finish } from "../testcheck.mjs";
import { createMtoonGlb, createMtoonMaterial } from "./buildmtoonglb.mjs";

const WHITE_IMAGE = { width: 1, height: 1, pixels: [255, 255, 255, 255] };
const FOLLOWED = { isMtoonFollowed: true };

//==============================================================================
// 재질 하나를 판 하나로 읽기.
//==============================================================================
function readMaterial(material, source = {}, outlineOptions = null) {
	const glb = createMtoonGlb({ plates: [{ center: [0, 0], size: 1, material: 0, color: source.color }], materials: [material], images: Array.from({ length: 8 }, () => WHITE_IMAGE), ...source });
	const arrays = readGlbArrays(glb, outlineOptions, ColorSpace.gamma, FOLLOWED);
	return { arrays: arrays, range: arrays.materialRanges[0], mtoon: arrays.materialRanges[0].mtoon, drawOptions: arrays.materialRanges[0].drawOptions };
}

//==============================================================================
// 색 셋을 견주기.
//==============================================================================
function checkColor(actualColor, expectedColor, tolerance, message) {
	expectedColor.forEach((value, index) => checkNear(actualColor[index], value, tolerance, `${message} [${index}]`));
}

//==============================================================================
// 배열이 바이트까지 같은지.
//==============================================================================
function checkSameArrays(actualArrays, expectedArrays, message) {
	for (const [name, value] of Object.entries(expectedArrays)) {
		if (ArrayBuffer.isView(value)) {
			check(Buffer.from(actualArrays[name].buffer).equals(Buffer.from(value.buffer)), `${message} ${name}`);
		}
	}
}

// 1. 옵션을 켜지 않으면 확장이 있어도 확장이 없는 것과 같다.
{
	const plainMaterial = { pbrMetallicRoughness: { baseColorFactor: [0.5, 0.4, 0.3, 1] }, emissiveFactor: [0.2, 0.1, 0] };
	const plate = { center: [0, 0], size: 1, material: 0, color: [0.5, 1, 1, 1] };
	const extendedGlb = createMtoonGlb({ plates: [plate], materials: [createMtoonMaterial({ outlineWidthMode: "worldCoordinates", outlineWidthFactor: 0.01 }, plainMaterial)] });
	const plainGlb = createMtoonGlb({ plates: [plate], materials: [plainMaterial] });
	for (const readOptions of [null, { isMaterialFollowed: true }, { isMtoonFollowed: false }]) {
		const extendedArrays = readGlbArrays(extendedGlb, null, ColorSpace.gamma, readOptions);
		const plainArrays = readGlbArrays(plainGlb, null, ColorSpace.gamma, readOptions);
		checkSameArrays(extendedArrays, plainArrays, "옵션 끔");
		checkJson(extendedArrays.materialRanges, plainArrays.materialRanges, "옵션 끔 재질 범위");
		check(!("mtoon" in extendedArrays.materialRanges[0]), "옵션 끔은 mtoon 칸이 없음");
	}
	// 확장이 없는 재질은 옵션을 켜도 isMaterialFollowed 와 같다.
	const followedArrays = readGlbArrays(plainGlb, null, ColorSpace.gamma, FOLLOWED);
	const surfaceArrays = readGlbArrays(plainGlb, null, ColorSpace.gamma, { isMaterialFollowed: true });
	checkSameArrays(followedArrays, surfaceArrays, "확장 없는 재질");
	checkEqual(followedArrays.materialRanges[0].mtoon, null, "확장 없는 재질의 mtoon");
	checkJson(followedArrays.materialRanges[0].drawOptions, surfaceArrays.materialRanges[0].drawOptions, "확장 없는 재질의 그리기 꼴");
}

// 2. 명세의 기본값.
{
	const { mtoon, drawOptions, arrays } = readMaterial(createMtoonMaterial({}));
	checkJson(mtoon.shadeColorFactor, [0, 0, 0], "shadeColorFactor 기본값");
	checkEqual(mtoon.shadingShiftFactor, 0, "shadingShiftFactor 기본값");
	checkEqual(mtoon.shadingToonyFactor, 0.9, "shadingToonyFactor 기본값");
	checkEqual(mtoon.giEqualizationFactor, 0.9, "giEqualizationFactor 기본값");
	checkJson(mtoon.matcapFactor, [1, 1, 1], "matcapFactor 기본값");
	checkJson(mtoon.parametricRimColorFactor, [0, 0, 0], "parametricRimColorFactor 기본값");
	checkEqual(mtoon.parametricRimFresnelPowerFactor, 5, "parametricRimFresnelPowerFactor 기본값");
	checkEqual(mtoon.rimLightingMixFactor, 1, "rimLightingMixFactor 기본값");
	checkEqual(mtoon.outlineWidthMode, "none", "outlineWidthMode 기본값");
	checkEqual(mtoon.outlineLightingMixFactor, 1, "outlineLightingMixFactor 기본값");
	checkJson([mtoon.matcapLightingMixFactor, mtoon.isMatcapRimMultiplied, mtoon.outlineWidthChannel, mtoon.outlineScaledMaxDistance, mtoon.lightColorAttenuationFactor], [1, true, 1, null, 0], "0.x 만 다른 칸은 1.0 의 값");
	checkJson(mtoon.unsupportedList, [], "못 옮긴 칸 없음");
	checkEqual(drawOptions.hasOutline, false, "바깥선 없음");
	checkEqual(arrays.outlineIndexData.length, 0, "껍데기 없음");
	check(drawOptions.shadeOffset === undefined && drawOptions.emissiveColor === undefined && drawOptions.renderQueue === undefined, "쓰지 않는 칸은 담지 않음");
}

// 3. 그늘 띠. (램프 칸 clamp((x - 자리 + 부드러움) / 부드러움), x = (dot x 0.5 + 0.5) + shadeOffset 이 명세의 linearstep 과 같다)
for (const [shift, toony] of [[0, 0.9], [-0.3, 0.5], [0.4, 0], [0.1, 1]]) {
	const { mtoon, drawOptions } = readMaterial(createMtoonMaterial({ shadingShiftFactor: shift, shadingToonyFactor: toony, shadeColorFactor: [0.5, 0.25, 0] }));
	const lightResponse = new ToonLightResponse();
	applyMtoonLightResponse(lightResponse, mtoon);
	const ramp = lightResponse.getShadeRamp();
	checkColor(ramp.colors[0], [0.5, 0.25, 0], 1e-9, "그늘 칸 색");
	checkColor(ramp.colors[1], [1, 1, 1], 1e-9, "밝은 칸 색");
	check(ramp.isHalfLambert === true, "반 램버트");
	for (const dot of [-1, -0.6, -0.2, 0.013, 0.35, 0.72, 1]) {
		const x = dot * 0.5 + 0.5 + (drawOptions.shadeOffset ?? 0);
		const feather = Math.max(ramp.feathers[1], 1e-9);
		const actual = Math.max(0, Math.min(1, (x - ramp.positions[1] + ramp.feathers[1]) / feather));
		const start = -1 + toony;
		const end = Math.max(1 - toony, start + 1e-9);
		const expected = Math.max(0, Math.min(1, (dot + shift - start) / (end - start)));
		checkNear(actual, expected, 1e-6, `띠 shift ${shift} toony ${toony} dot ${dot}`);
	}
}

// 4. 그늘 색의 길.
{
	const base = { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.4, 1] } };
	const ratioShade = resolveMtoonShade(readMaterial(createMtoonMaterial({ shadeColorFactor: [0.4, 0.25, 0.1] }, base)).mtoon);
	checkColor(ratioShade.rampColor, [0.5, 0.5, 0.25], 1e-9, "그늘 색 / 바탕색");
	checkEqual(ratioShade.isTextureUsed, false, "그림이 없으면 램프");
	const sameTextures = { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.4, 1], baseColorTexture: { index: 1 } } };
	checkEqual(resolveMtoonShade(readMaterial(createMtoonMaterial({ shadeMultiplyTexture: { index: 1 }, shadeColorFactor: [0.4, 0.25, 0.1] }, sameTextures)).mtoon).isTextureUsed, false, "같은 그림이면 램프");
	const otherShade = readMaterial(createMtoonMaterial({ shadeMultiplyTexture: { index: 2 }, shadeColorFactor: [0.4, 0.25, 0.1] }, sameTextures));
	checkEqual(resolveMtoonShade(otherShade.mtoon).isTextureUsed, true, "다른 그림이면 그늘 색 텍스처");
	checkEqual(otherShade.drawOptions.shadeColorBlend, "replace", "그늘 색 텍스처는 바꾸기");
	checkEqual(resolveMtoonShade(readMaterial(createMtoonMaterial({ shadeColorFactor: [1, 1, 1] }, base)).mtoon).isTextureUsed, true, "바탕보다 밝은 그늘은 텍스처");
	checkNear(resolveMtoonShade(readMaterial(createMtoonMaterial({ shadeColorFactor: [0.8, 0.5, 0.4] }, base)).mtoon).rampColor[0], 0.98, 1e-9, "같은 색의 그늘은 휘도 한도");
}

// 5. 빛남, 꼭짓점 색, 노멀, 매트캡, 림.
{
	const material = createMtoonMaterial(
		{ matcapTexture: { index: 3 }, matcapFactor: [0.5, 0.5, 1], parametricRimColorFactor: [0.3, 0.2, 0.1], parametricRimFresnelPowerFactor: 3, rimLightingMixFactor: 0.25, rimMultiplyTexture: { index: 4 } },
		{ pbrMetallicRoughness: { baseColorFactor: [0.5, 0.5, 0.5, 1], baseColorTexture: { index: 0 } }, emissiveFactor: [0.5, 0, 0.25], emissiveTexture: { index: 1 }, normalTexture: { index: 2, scale: 0.7 } });
	const { mtoon, drawOptions, arrays } = readMaterial(material, { color: [0.1, 0.1, 0.1, 1] });
	checkColor(drawOptions.emissiveColor, [Math.pow(0.5, 1 / 2.2), 0, Math.pow(0.25, 1 / 2.2)], 1e-9, "빛남 색은 sRGB");
	checkEqual(drawOptions.normalScale, 0.7, "노멀 세기");
	checkEqual(drawOptions.matcapBlend, "add", "매트캡은 더하기");
	checkEqual(mtoon.matcapTexture.imageIndex, 3, "매트캡 그림");
	checkEqual(mtoon.rimMultiplyTexture.imageIndex, 4, "림 곱 그림");
	const darkArrays = readMaterial(material, { color: [1, 1, 1, 1] }).arrays;
	checkSameArrays(arrays, darkArrays, "꼭짓점 색은 읽지 않음");
	const lightResponse = new ToonLightResponse();
	applyMtoonLightResponse(lightResponse, mtoon);
	const rimLight = lightResponse.getRimLight();
	checkEqual(JSON.stringify(rimLight).includes("[0.3,0.2,0.1]"), true, "림 색");
	checkJson([lightResponse.getLightColorUsageAmount().rim, lightResponse.getLightColorUsageAmount().matcap], [0.25, 0.25], "림과 매트캡의 빛 색 몫");
}

// 5-1. 빛남 세기.
{
	const readStrong = (material, strength) => readMaterial(createMtoonMaterialWithStrength(material, strength)).drawOptions;
	const createMtoonMaterialWithStrength = (material, strength) => {
		return createMtoonMaterial({}, { ...material, extensions: { KHR_materials_emissive_strength: { emissiveStrength: strength } } });
	};
	const strong = readStrong({ emissiveFactor: [0.5, 0.5, 0.5] }, 3);
	checkEqual(strong.emissiveIntensity, 3, "빛남 세기");
	checkNear(strong.emissiveColor[0], Math.pow(0.5, 1 / 2.2), 1e-9, "빛남 색은 그대로");
	checkEqual("emissiveIntensity" in readStrong({ emissiveFactor: [0.5, 0.5, 0.5] }, 1), false, "세기 1 이면 칸이 없음");
	checkEqual("emissiveIntensity" in readStrong({}, 3), false, "빛남이 없으면 칸이 없음");
}

// 6. 비침의 차례.
{
	const readQueue = (extension) => {
		const { drawOptions } = readMaterial(createMtoonMaterial(extension, { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.5] } }));
		return [drawOptions.renderQueue, drawOptions.depthWrite ?? false, drawOptions.alpha, drawOptions.blendMode];
	};
	checkJson(readQueue({}), [3000, false, 0.5, "premultiplied"], "비침");
	checkJson(readQueue({ renderQueueOffsetNumber: -4 }), [2996, false, 0.5, "premultiplied"], "비침 앞으로");
	checkJson(readQueue({ renderQueueOffsetNumber: 4 }), [3000, false, 0.5, "premultiplied"], "비침은 뒤로 못 감");
	checkJson(readQueue({ transparentWithZWrite: true, renderQueueOffsetNumber: 12 }), [2510, true, 0.5, "premultiplied"], "깊이를 쓰는 비침");
	const opaque = readMaterial(createMtoonMaterial({ transparentWithZWrite: true, renderQueueOffsetNumber: 3 }, { alphaMode: "MASK", alphaCutoff: 0.4, doubleSided: true })).drawOptions;
	check(opaque.renderQueue === undefined && opaque.depthWrite === undefined, "BLEND 가 아니면 차례를 바꾸지 않음");
	checkEqual(opaque.alphaCutoff, 0.4, "알파 문턱");
	checkEqual(opaque.cullMode, "off", "양면");
}

// 7. 바깥선 껍데기.
{
	const outlined = createMtoonMaterial({ outlineWidthMode: "worldCoordinates", outlineWidthFactor: 0.05, outlineColorFactor: [0.25, 0, 0], outlineLightingMixFactor: 0.5 });
	const glb = createMtoonGlb({ plates: [{ center: [0, 0], size: 1, material: 0 }, { center: [2, 0], size: 1, material: 1 }, { center: [4, 0], size: 1, material: 0 }], materials: [outlined, {}] });
	const arrays = readGlbArrays(glb, null, ColorSpace.gamma, FOLLOWED);
	const optionsList = arrays.materialRanges.map((range) => range.drawOptions);
	checkJson(optionsList.map((options) => options.hasOutline), [true, false, true], "MToon 만 껍데기");
	const shellCount = optionsList[0].outlineIndexCount;
	check(shellCount >= 6, "껍데기 번호");
	checkJson([optionsList[0].outlineIndexStart, optionsList[2].outlineIndexStart], [0, shellCount], "프리미티브마다의 자리");
	checkEqual(arrays.outlineIndexData.length, shellCount * 2, "껍데기 모두");
	checkNear(arrays.outlineVertexData[2] - arrays.outlineBaseData[2], 0.05, 1e-6, "굵기는 미터");
	checkColor(optionsList[0].outlineColor, [Math.pow(0.25, 1 / 2.2), 0, 0, 1], 1e-9, "선 색은 sRGB");
	checkEqual(optionsList[0].outlineBaseColorBlend, 0.5, "선에 바탕색 섞기");
	const lightResponse = new ToonLightResponse();
	applyMtoonLightResponse(lightResponse, arrays.materialRanges[0].mtoon);
	checkEqual(lightResponse.getLightColorUsageAmount().outline, 0.5, "선의 빛 색 몫");
	checkEqual(readGlbArrays(glb, { width: 0 }, ColorSpace.gamma, FOLLOWED).outlineIndexData.length, 0, "굵기 0 이면 짓지 않음");
	// 노드 껍데기에는 MToon 이 들지 않는다.
	const nodeArrays = readGlbArrays(glb, { width: 0.1, addedParts: ["plates"] }, ColorSpace.gamma, FOLLOWED);
	checkEqual(nodeArrays.outlineIndexData.length, shellCount * 3, "노드 껍데기는 나머지 재질만");
	const partArrays = readGlbNodeArrays(glb, null, ColorSpace.gamma, FOLLOWED).plates;
	checkJson(partArrays.materialRanges, arrays.materialRanges, "노드마다 읽기도 같음");
	// 이어 붙이면 껍데기 자리도 옮겨진다.
	const combined = MeshBuilder.combine([{ arrays: arrays }, { arrays: arrays }]);
	checkJson(combined.materialRanges.map((range) => range.drawOptions.outlineIndexStart ?? -1), [0, -1, shellCount, shellCount * 2, -1, shellCount * 3], "이어 붙인 껍데기 자리");
	// 뼈대 메시의 굵기는 쉬는 자세의 크기로 바꾼다. (위치 100 배, 본 0.01 배)
	const skinnedArrays = readGlbArrays(createMtoonGlb({ plates: [{ center: [0, 0], size: 1, material: 0 }], materials: [outlined], isSkinned: true }), null, ColorSpace.gamma, FOLLOWED);
	checkNear(skinnedArrays.outlineVertexData[2] - skinnedArrays.outlineBaseData[2], 5, 1e-4, "뼈대 메시의 굵기");
}

// 8. 텍스처 흐름과 옮김.
{
	const transform = { offset: [0.5, 0], rotation: Math.PI / 2, scale: [2, 4] };
	const scrolled = readMaterial(createMtoonMaterial({ uvAnimationScrollXSpeedFactor: 0.1, uvAnimationScrollYSpeedFactor: 0.2 }, { pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: transform } } } })).mtoon;
	checkColor([...scrolled.uvScrollSpeed, 0], [0.8, -0.2, 0], 1e-9, "흐름은 옮김의 돌림과 배를 거침");
	const rotated = readMaterial(createMtoonMaterial({ uvAnimationRotationSpeedFactor: 1, parametricRimLiftFactor: 0.2, parametricRimColorFactor: [1, 1, 1] })).mtoon;
	checkJson(rotated.unsupportedList, [], "돌림과 림 들기를 옮김");
	checkJson(rotated.uvMotion, { pivot: [0.5, 0.5], axes: [1, 0, 0, 1], isScrolledFirst: false }, "옮김이 없는 돌림");
	const liftedResponse = new ToonLightResponse();
	applyMtoonLightResponse(liftedResponse, rotated);
	checkEqual(liftedResponse.getRimLift(), 0.2, "림 들기");
	// 구워진 옮김의 축과 중심. (u' = 0.5 + 4 v, v' = -2 u)
	const turned = readMaterial(createMtoonMaterial({ uvAnimationRotationSpeedFactor: 1 }, { pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: transform } } } })).mtoon;
	checkColor([...turned.uvMotion.pivot, 0], [2.5, -1, 0], 1e-9, "돌림의 중심은 옮김을 거침");
	checkColor([...turned.uvMotion.axes.slice(0, 2), 0], [0, -2, 0], 1e-9, "돌림의 U 축");
	checkColor([...turned.uvMotion.axes.slice(2), 0], [4, 0, 0], 1e-9, "돌림의 V 축");
	// 꼭짓점에 굽는 돌림의 방향. (크로노스의 시험 모형 TextureTransformTest 의 초록 표시 쪽)
	const plainUvData = readMaterial(createMtoonMaterial({}, { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } })).arrays.uvData;
	const bakedUvData = readMaterial(createMtoonMaterial({}, { pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: transform } } } })).arrays.uvData;
	for (let valueIndex = 0; valueIndex < plainUvData.length; valueIndex += 2) {
		checkColor([bakedUvData[valueIndex], bakedUvData[valueIndex + 1], 0], [0.5 + 4 * plainUvData[valueIndex + 1], -2 * plainUvData[valueIndex], 0], 1e-6, "꼭짓점에 구운 돌림");
	}
	const masked = readMaterial(createMtoonMaterial({ uvAnimationScrollXSpeedFactor: 0.1, uvAnimationMaskTexture: { index: 1 } })).mtoon;
	checkJson([masked.unsupportedList, masked.uvScrollSpeed], [[], [0.1, 0]], "마스크가 있는 흐름");
	checkJson([masked.uvAnimationMaskTexture.imageIndex, masked.uvAnimationMaskChannel, masked.uvMotion !== null, scrolled.uvMotion], [1, 2, true, null], "마스크는 B, 흐름만이면 uvMotion 이 없음");
	const still = readMaterial(createMtoonMaterial({ uvAnimationMaskTexture: { index: 1, texCoord: 1 } })).mtoon;
	checkJson([still.uvAnimationMaskTexture, still.uvMotion, still.unsupportedList], [null, null, []], "움직이지 않으면 마스크를 읽지 않음");
	const mixed = readMaterial(createMtoonMaterial({ shadeMultiplyTexture: { index: 1, texCoord: 1 }, rimMultiplyTexture: { index: 2 } }, { pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: transform } } } })).mtoon;
	checkJson(mixed.unsupportedList, ["shadeMultiplyTexture.texCoord", "rimMultiplyTexture.KHR_texture_transform"], "텍스처마다 다른 옮김");
	// 바탕 텍스처가 없으면 처음 쓰는 텍스처의 옮김을 굽는다.
	const shadeOnly = readMaterial(createMtoonMaterial({ shadeMultiplyTexture: { index: 1, extensions: { KHR_texture_transform: { offset: [0.25, 0] } } } }));
	checkNear(shadeOnly.arrays.uvData[0], 0.25, 1e-6, "그늘 텍스처의 옮김");
	checkJson(shadeOnly.mtoon.unsupportedList, [], "모두 같은 옮김");
	const sampled = readMaterial(createMtoonMaterial({}, { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }), { textures: [{ source: 5, sampler: 0 }], samplers: [{ wrapS: 33071, magFilter: 9728 }] }).mtoon;
	checkJson(sampled.baseColorTexture, { imageIndex: 5, isRepeated: false, isFiltered: false }, "샘플러");
}

// 9. 그림 다시 묶기.
{
	const shiftPixels = { width: 1, height: 1, data: new Uint8Array([128, 0, 0, 255]) };
	const rimPixels = { width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 0]) };
	checkJson([...packMtoonMaskPixels(rimPixels, null, 1, ColorSpace.gamma, true).data], [255, 255, 255, 128, 255, 0, 0, 128], "림 곱은 G 와 B");
	checkJson([...packMtoonMaskPixels(rimPixels, null, 1, ColorSpace.gamma, false).data], [255, 255, 255, 128, 255, 0, 255, 128], "0.x 의 림 곱은 G 만");
	checkJson([...packMtoonMaskPixels(null, shiftPixels, 1, ColorSpace.gamma, true).data], [255, 255, 255, 192], "그늘 자리는 A");
	checkJson([...packMtoonMaskPixels(null, shiftPixels, -1, ColorSpace.gamma, true).data], [255, 255, 255, 64], "배가 음수면 반대로");
	checkEqual(packMtoonMaskPixels(null, null, 1, ColorSpace.gamma, true), null, "둘 다 없으면 null");
	checkEqual(readMaterial(createMtoonMaterial({ shadingShiftTexture: { index: 0, scale: -0.6 } })).drawOptions.shadeGradeStrength, 0.3, "그늘 자리의 세기");
	checkJson([...readMtoonOutlineWidthPixels({ width: 1, height: 1, data: new Uint8Array([1, 77, 3, 4]) }, 1).data], [77, 77, 77, 255], "굵기는 G 를 R 로");
	checkJson([...readMtoonOutlineWidthPixels({ width: 1, height: 1, data: new Uint8Array([11, 77, 3, 4]) }, 0).data], [11, 11, 11, 255], "0.x 의 굵기는 R");
	const factored = multiplyMtoonPixels({ width: 1, height: 1, data: new Uint8Array([255, 128, 0, 9]) }, [0.5, 1, 1], ColorSpace.gamma).data;
	checkJson([...factored], [Math.round(Math.pow(0.5, 1 / 2.2) * 255), 128, 0, 9], "선형으로 곱하고 알파는 그대로");
}

// 10. 바탕빛 고르기와 장면 빛 베끼기.
{
	const sceneLight = new LightEnvironment();
	sceneLight.setLight([0, -1, 0], [1, 0.9, 0.8], [0.4, 0.4, 0.4], [0.2, 0, 0]);
	sceneLight.setFillLight([1, 0, 0], [0.1, 0.2, 0.3]);
	sceneLight.setPointLights([{ position: [1, 2, 3], color: [1, 0, 0], intensity: 2, range: 5 }]);
	sceneLight.setFog([0.1, 0.2, 0.3], 5, 50);
	const materialLight = new LightEnvironment();
	materialLight.copyFrom(sceneLight);
	checkJson([materialLight.getSunColor(), materialLight.getFillLight(), materialLight.getPointLights(), materialLight.getFog(), materialLight.isQualityFollowing("pointLightLimit")], [sceneLight.getSunColor(), sceneLight.getFillLight(), sceneLight.getPointLights(), sceneLight.getFog(), true], "빛 베끼기");
	applyMtoonAmbientLight(materialLight, readMaterial(createMtoonMaterial({ giEqualizationFactor: 0.5 })).mtoon);
	checkColor(materialLight.getSkyColor(), [0.35, 0.3, 0.3], 1e-9, "하늘색은 평균 쪽으로");
	checkColor(materialLight.getGroundColor(), [0.25, 0.1, 0.1], 1e-9, "땅색은 평균 쪽으로");
	checkJson(sceneLight.getSkyColor(), [0.4, 0.4, 0.4], "장면 빛은 그대로");
}

// 11. VRM 0.x.
{
	const properties = {
		name: "skin",
		shader: "VRM/MToon",
		renderQueue: 3001,
		floatProperties: { _ShadeShift: -0.8, _ShadeToony: 0.9, _BlendMode: 3, _CullMode: 0, _IndirectLightIntensity: 0.3, _RimFresnelPower: 4, _RimLift: 0.1, _RimLightingMix: 0.5, _OutlineWidthMode: 1, _OutlineWidth: 0.5, _OutlineColorMode: 1, _OutlineLightingMix: 0.75, _UvAnimScrollX: 0.1, _UvAnimScrollY: 0.2 },
		vectorProperties: { _Color: [0.5, 0.5, 0.5, 0.6], _ShadeColor: [0.5, 0, 1, 1], _RimColor: [1, 1, 1, 1], _OutlineColor: [0, 0.5, 0, 1], _EmissionColor: [0.1, 0, 0, 1] },
		textureProperties: { _MainTex: 0, _ShadeTexture: 1, _SphereAdd: 2, _RimTexture: 3 },
	};
	const readLegacy = (changes = {}, material = {}) => {
		return readMaterial(material, { extensions: { VRM: { materialProperties: [{ ...properties, ...changes }] } } });
	};
	const { mtoon, range, drawOptions } = readLegacy();
	const decode = (value) => Math.pow((value + 0.055) / 1.055, 2.4);
	// 띠의 두 끝: dot = -1 + toony - shift 와 1 - toony - shift.
	checkNear(-1 + mtoon.shadingToonyFactor - mtoon.shadingShiftFactor, -0.8, 1e-9, "0.x 띠의 시작");
	checkNear(1 - mtoon.shadingToonyFactor - mtoon.shadingShiftFactor, 1 + 0.9 * (-0.8 - 1), 1e-9, "0.x 띠의 끝");
	checkColor(mtoon.shadeColorFactor, [decode(0.5), 0, 1], 1e-9, "0.x 그늘 색은 sRGB");
	checkColor(range.baseColorFactor, [decode(0.5), decode(0.5), decode(0.5)], 1e-9, "0.x 바탕색");
	checkEqual(range.baseColorFactor[3], 0.6, "0.x 불투명도");
	checkJson(mtoon.emissiveFactor, [0.1, 0, 0], "0.x 빛남은 선형");
	checkJson([mtoon.baseColorTexture.imageIndex, mtoon.shadeMultiplyTexture.imageIndex, mtoon.matcapTexture.imageIndex, mtoon.rimMultiplyTexture.imageIndex], [0, 1, 2, 3], "0.x 그림");
	checkNear(mtoon.giEqualizationFactor, 0.7, 1e-9, "0.x 바탕빛");
	checkNear(mtoon.outlineWidthFactor, 0.005, 1e-9, "0.x 굵기는 센티미터");
	checkEqual(mtoon.outlineLightingMixFactor, 0.75, "0.x 선의 빛 몫");
	checkEqual(mtoon.rimLightingMixFactor, 0.5, "0.x 림의 빛 몫");
	checkJson(mtoon.uvScrollSpeed, [0.1, -0.2], "0.x 의 V 는 반대");
	checkJson([drawOptions.renderQueue, drawOptions.depthWrite, drawOptions.cullMode], [2501, true, "off"], "0.x 깊이를 쓰는 비침 (혼자면 첫 자리)");
	// 서술이 glTF 재질을 덮는다. 서술에 없는 칸만 glTF 재질이다.
	const fallbackMaterial = { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], baseColorTexture: { index: 6 } }, emissiveFactor: [1, 1, 1], doubleSided: false, alphaCutoff: 0.9 };
	const covered = readLegacy({}, fallbackMaterial);
	checkColor(covered.range.baseColorFactor, [decode(0.5), decode(0.5), decode(0.5)], 1e-9, "서술의 바탕색이 먼저");
	checkJson([covered.mtoon.baseColorTexture.imageIndex, covered.mtoon.emissiveFactor, covered.drawOptions.cullMode], [0, [0.1, 0, 0], "off"], "서술의 그림과 빛남과 면이 먼저");
	const uncovered = readLegacy({ floatProperties: {}, vectorProperties: {}, textureProperties: {} }, fallbackMaterial);
	checkJson([uncovered.range.baseColorFactor, uncovered.mtoon.baseColorTexture.imageIndex, uncovered.mtoon.emissiveFactor, uncovered.drawOptions.cullMode], [[1, 0, 0, 1], 6, [1, 1, 1], "back"], "서술에 없으면 glTF 재질");
	// 0.x 셰이더의 기본값.
	checkColor(uncovered.mtoon.shadeColorFactor, [0.97, 0.81, 0.86].map(decode), 1e-9, "0.x 그늘 색 기본값");
	checkJson([uncovered.mtoon.rimLightingMixFactor, uncovered.mtoon.parametricRimFresnelPowerFactor, uncovered.mtoon.outlineWidthMode, uncovered.mtoon.outlineLightingMixFactor], [0, 1, "none", 0], "0.x 림과 바깥선 기본값");
	checkNear(uncovered.mtoon.shadingToonyFactor, 0.95, 1e-9, "0.x 띠 기본값 (UniVRM 의 셰이더 처음 값과 같다)");
	checkNear(uncovered.mtoon.shadingShiftFactor, -0.05, 1e-9, "0.x 띠 자리 기본값");
	// 그늘 그림이 없으면 바탕 그림이다.
	const shadeless = readLegacy({ textureProperties: { _MainTex: 4 } });
	checkEqual(shadeless.mtoon.shadeMultiplyTexture.imageIndex, 4, "0.x 그늘 그림이 없으면 바탕 그림");
	checkEqual(resolveMtoonShade(shadeless.mtoon).isTextureUsed, false, "같은 그림이라 램프");
	// 매트캡은 빛과 림 곱을 받지 않는다.
	const legacyResponse = new ToonLightResponse();
	applyMtoonLightResponse(legacyResponse, mtoon);
	checkJson([legacyResponse.getLightColorUsageAmount().rim, legacyResponse.getLightColorUsageAmount().matcap, mtoon.isMatcapRimMultiplied, mtoon.outlineWidthChannel], [0.5, 0, false, 0], "0.x 의 매트캡과 굵기 채널");
	// 그림자 받기의 값이 0 이어도 0.x 셰이더는 그림자를 받는다. 옮기지 못하는 그림은 이름으로 남긴다.
	const graded = readLegacy({ floatProperties: { _ReceiveShadowRate: 0 }, textureProperties: { _ShadingGradeTexture: 1, _ReceiveShadowTexture: 2 } });
	checkEqual(graded.drawOptions.receivesShadow, undefined, "0.x 는 늘 그림자를 받음");
	checkJson(graded.mtoon.unsupportedList, ["_ShadingGradeTexture", "_ReceiveShadowTexture"], "0.x 의 없는 칸");
	// UV 의 옮김은 _MainTex 의 벡터이고 V 를 뒤집는다. 흐름은 옮김보다 나중이라 배를 곱하지 않는다. 돌림은 1 초의 바퀴 수다.
	const tiled = readLegacy({ floatProperties: { _UvAnimScrollX: 0.1, _UvAnimScrollY: 0.2, _UvAnimRotation: 0.5 }, vectorProperties: { _MainTex: [0.25, 0.125, 2, 4] } });
	checkJson([...tiled.arrays.uvData.slice(0, 6)], [0.25, 0.875, 2.25, 0.875, 2.25, -3.125], "0.x 의 UV 옮김");
	checkJson(tiled.mtoon.uvScrollSpeed, [0.1, -0.2], "0.x 의 흐름은 옮김보다 나중");
	checkNear(tiled.mtoon.uvAnimationRotationSpeedFactor, Math.PI, 1e-9, "0.x 의 돌림은 바퀴 수");
	checkJson(tiled.mtoon.unsupportedList, [], "모든 그림이 같은 옮김");
	checkJson(tiled.mtoon.uvMotion, { pivot: [0.5, 0.5], axes: [1, 0, 0, 1], isScrolledFirst: true }, "0.x 는 옮긴 UV 를 흐른 다음 돌림");
	const maskedLegacy = readLegacy({ floatProperties: { _UvAnimScrollX: 0.1, _UvAnimRotation: 0.5 }, textureProperties: { _UvAnimMaskTexture: 5 } }).mtoon;
	checkJson([maskedLegacy.uvAnimationMaskTexture.imageIndex, maskedLegacy.uvAnimationMaskChannel, maskedLegacy.unsupportedList], [5, 0, ["uvAnimationMaskTexture"]], "0.x 의 마스크는 R, 흐름과 돌림이 다 있으면 차례가 다름");
	// 그리기 차례는 값의 차이가 아니라 늘어놓은 자리다.
	const queueGlb = createMtoonGlb({
		plates: [0, 1, 2, 3, 4].map((index) => ({ center: [index, 0], size: 1, material: index })),
		materials: [{}, {}, {}, {}, {}],
		extensions: { VRM: { materialProperties: [[2, 2960], [2, 3000], [2, 2980], [3, 2540], [3, 2501]].map(([blendMode, renderQueue]) => ({ shader: "VRM/MToon", renderQueue: renderQueue, floatProperties: { _BlendMode: blendMode } })) } },
	});
	checkJson(readGlbArrays(queueGlb, null, ColorSpace.gamma, FOLLOWED).materialRanges.map((materialRange) => materialRange.drawOptions.renderQueue), [2998, 3000, 2999, 2502, 2501], "0.x 의 그리기 차례");
	const screen = readLegacy({ floatProperties: { _OutlineWidthMode: 2, _OutlineWidth: 1, _OutlineColorMode: 0 } }).mtoon;
	checkJson([screen.outlineWidthMode, screen.outlineWidthFactor, screen.outlineLightingMixFactor], ["screenCoordinates", 0.005, 0], "0.x 화면 굵기");
	checkJson([screen.outlineScaledMaxDistance, mtoon.outlineScaledMaxDistance], [1, null], "0.x 화면 굵기의 거리 한도");
	checkEqual(readLegacy({ shader: "VRM/UnlitTexture" }).mtoon, null, "0.x 의 다른 셰이더는 그대로");
	checkEqual(readLegacy({ shader: "VRM_USE_GLTFSHADER" }).mtoon, null, "0.x 의 glTF 재질은 그대로");
	// 1.0 확장이 같이 있으면 1.0 이 먼저다.
	checkEqual(readLegacy({}, createMtoonMaterial({ shadingToonyFactor: 0.2 })).mtoon.shadingToonyFactor, 0.2, "1.0 이 먼저");
}

finish("GLB 의 MToon 읽기");

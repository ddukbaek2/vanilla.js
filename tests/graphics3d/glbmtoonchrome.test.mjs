//==============================================================================
// GLB 의 VRM 툰 재질(MToon)을 툰 렌더러로 그린 화소가 명세의 식과 같은지의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/glbmtoonchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 판마다 재질 하나인 모형(buildmtoonglb.mjs)을 readGlbArrays 의 isMtoonFollowed 와 MtoonMaterialSet 으로 그려, 판 가운데 화소를 VRMC_materials_mtoon-1.0 의 식으로 셈한 색과 견준다.
//   판은 화면을 보고 노멀만 판마다 다르다. 보는 쪽은 직교라 어디서나 +Z 다.
// - 감마와 선형 색 공간 모두 본다. (그림을 푸는 곡선과 화면에 쓰는 곡선이 감마는 pow 2.2, 선형은 sRGB 표준 곡선)
// - 텍스처의 흐름과 돌림과 마스크(1.0 과 0.x, 옮김이 구워진 UV)는 시각마다 명세의 식으로 옮긴 좌표의 색과 견준다.
// - 텍스처 흐름, 화면 비율 바깥선, 기본 빛 따라가기, 지우기도 보고, GL 오류가 없다.
// - 같은 판을 뼈대 모형(SkinnedModel)으로 읽어 MtoonMaterialSet.loadForSkinnedModel 의 드로어블마다의 꼴로 그려도 같은 화소다. (노드 차례가 장면 나무의 차례와 달라도)
// - isMtoonFollowed 로 읽은 뼈대 모형은 바깥선 껍데기도 readGlbArrays 의 것과 같은 화소다. (쉬는 자세, 뼈대가 움직인 자세, 모프, 크기와 거울이 걸린 스킨 없는 노드)
//   바깥선이 몸을 따라 움직이고, 켜지 않고 읽은 모형에는 껍데기가 없고 GPU 바이트가 껍데기만큼 작다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkNear, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";
import { createMtoonGlb, createMtoonMaterial } from "./buildmtoonglb.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");

const SUN_DIRECTION = [0, -0.6, -0.8]; // 빛이 나아가는 쪽. (+Z 판의 dot(N, L) 은 0.8)
const SUN_COLOR = [0.7, 0.6, 0.5];
const SKY_COLOR = [0.2, 0.25, 0.3];
const GROUND_COLOR = [0.1, 0.05, 0];
const COLUMN_COUNT = 5;
const FRONT = [0, 0, 1];
const UP = [0, 1, 0];
const SIDE = [Math.sqrt(0.75), 0, 0.5]; // dot(N, V) 0.5, dot(N, L) 0.4.

const solidImage = (color) => ({ width: 2, height: 2, pixels: [0, 1, 2, 3].flatMap(() => [...color, 255]) });
const IMAGES = [
	solidImage([200, 120, 60]), // 0 바탕.
	solidImage([90, 40, 160]), // 1 그늘.
	solidImage([128, 0, 0]), // 2 그늘 자리.
	solidImage([60, 120, 180]), // 3 매트캡.
	solidImage([150, 150, 150]), // 4 림 곱.
	{ width: 2, height: 1, pixels: [255, 0, 0, 255, 0, 255, 0, 255] }, // 5 왼쪽 빨강, 오른쪽 초록.
];
const CURVE_TABLE = {
	gamma: { decode: (value) => Math.pow(value, 2.2), encode: (value) => Math.pow(value, 1 / 2.2) },
	linear: { decode: (value) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)), encode: (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055) },
};
const BASE = { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.6, 0.4, 1] } };
const TEXTURED = { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.6, 0.4, 1], baseColorTexture: { index: 0 } } };

// 판마다의 이름, 확장, glTF 재질, 노멀. (tolerance 는 화소 255 의 단계)
const caseList = [
	{ name: "밝은 쪽", extension: { shadeColorFactor: [0.4, 0.2, 0.1] }, material: BASE, normal: FRONT },
	{ name: "그늘", extension: { shadeColorFactor: [0.4, 0.2, 0.1], shadingShiftFactor: -1 }, material: BASE, normal: FRONT },
	{ name: "띠 가운데", extension: { shadeColorFactor: [0.4, 0.2, 0.1], shadingShiftFactor: -0.9, shadingToonyFactor: 0.5 }, material: BASE, normal: FRONT },
	{ name: "검은 그늘", extension: { shadingShiftFactor: -1 }, material: BASE, normal: FRONT },
	{ name: "같은 그림의 그늘", extension: { shadeColorFactor: [0.4, 0.2, 0.1], shadingShiftFactor: -1, shadeMultiplyTexture: { index: 0 } }, material: TEXTURED, normal: FRONT },
	{ name: "다른 그림의 그늘", extension: { shadeColorFactor: [0.9, 0.8, 1], shadingShiftFactor: -1, shadeMultiplyTexture: { index: 1 } }, material: TEXTURED, normal: FRONT, isShadeAmbient: true },
	{ name: "다른 그림의 밝은 쪽", extension: { shadeColorFactor: [0.9, 0.8, 1], shadeMultiplyTexture: { index: 1 } }, material: TEXTURED, normal: FRONT },
	{ name: "바탕 그림만 있는 그늘", extension: { shadeColorFactor: [0.3, 0.2, 0.5], shadingShiftFactor: -1 }, material: TEXTURED, normal: FRONT, isShadeAmbient: true },
	{ name: "바탕보다 밝은 그늘", extension: { shadeColorFactor: [0.9, 0.9, 0.9], shadingShiftFactor: -1 }, material: BASE, normal: FRONT, isShadeAmbient: true },
	{ name: "그늘 자리 텍스처", extension: { shadeColorFactor: [0.4, 0.2, 0.1], shadingShiftFactor: -0.6, shadingToonyFactor: 0.2, shadingShiftTexture: { index: 2, scale: -0.7 } }, material: BASE, normal: FRONT },
	{ name: "림", extension: { shadeColorFactor: [0.4, 0.2, 0.1], parametricRimColorFactor: [0.5, 0.3, 0.6], parametricRimFresnelPowerFactor: 2, rimLightingMixFactor: 0 }, material: BASE, normal: SIDE },
	{ name: "들린 림", extension: { shadeColorFactor: [0.4, 0.2, 0.1], parametricRimColorFactor: [0.5, 0.3, 0.6], parametricRimFresnelPowerFactor: 2, parametricRimLiftFactor: 0.2, rimLightingMixFactor: 0 }, material: BASE, normal: SIDE },
	{ name: "빛을 받는 림과 림 곱", extension: { shadeColorFactor: [0.4, 0.2, 0.1], parametricRimColorFactor: [0.5, 0.3, 0.6], parametricRimFresnelPowerFactor: 1, rimLightingMixFactor: 0.6, rimMultiplyTexture: { index: 4 } }, material: BASE, normal: SIDE },
	{ name: "매트캡", extension: { shadeColorFactor: [0.4, 0.2, 0.1], matcapTexture: { index: 3 }, matcapFactor: [1, 0.5, 0.25], rimLightingMixFactor: 0.5 }, material: BASE, normal: SIDE },
	{ name: "빛남", extension: { shadeColorFactor: [0.4, 0.2, 0.1], shadingShiftFactor: -1 }, material: { ...BASE, emissiveFactor: [0.1, 0.3, 0.2] }, normal: FRONT },
	{ name: "빛남 그림", extension: { shadeColorFactor: [0.4, 0.2, 0.1], shadingShiftFactor: -1 }, material: { ...BASE, emissiveFactor: [0.5, 0.5, 1], emissiveTexture: { index: 0 } }, normal: FRONT },
	{ name: "빛남 세기", extension: { shadeColorFactor: [0.4, 0.2, 0.1], shadingShiftFactor: -1 }, material: { ...BASE, emissiveFactor: [0.02, 0.1, 0.05], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 4 } } }, normal: FRONT },
	{ name: "빛남 그림의 세기", extension: { shadeColorFactor: [0.4, 0.2, 0.1], shadingShiftFactor: -1 }, material: { ...BASE, emissiveFactor: [0.2, 0.3, 0.5], emissiveTexture: { index: 0 }, extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2.5 } } }, normal: FRONT },
	{ name: "검은 빛남 색의 그림", extension: { shadingShiftFactor: -1 }, material: { ...BASE, emissiveTexture: { index: 0 } }, normal: FRONT },
	{ name: "바탕빛 그대로", extension: { giEqualizationFactor: 0, shadingShiftFactor: -2 }, material: BASE, normal: UP },
	{ name: "바탕빛 고르기", extension: { giEqualizationFactor: 0.8, shadingShiftFactor: -2 }, material: BASE, normal: UP },
	{ name: "비침", extension: { shadeColorFactor: [0.4, 0.2, 0.1], transparentWithZWrite: true }, material: { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [0.8, 0.6, 0.4, 0.5] } }, normal: FRONT },
	{ name: "흐르는 그림", extension: { shadeColorFactor: [1, 1, 1], uvAnimationScrollXSpeedFactor: 0.25 }, material: { pbrMetallicRoughness: { baseColorTexture: { index: 5 } } }, normal: FRONT, isSkipped: true },
];

//==============================================================================
// 명세의 식으로 셈한 선형 색. (rim 의 lighting 은 해의 색으로 본다, 명세에 정의가 없다)
// - isShadeAmbient 면 바탕빛을 그늘 색에 곱한다. (그늘 색 텍스처의 길, 명세는 늘 바탕색에 곱한다)
//==============================================================================
function readExpectedColor({ extension, material, normal, isShadeAmbient }, curve) {
	const pbr = material.pbrMetallicRoughness;
	const factor = pbr.baseColorFactor ?? [1, 1, 1, 1];
	const readTexel = (textureInfo) => (textureInfo !== undefined ? IMAGES[textureInfo.index].pixels.slice(0, 3).map((value) => curve.decode(value / 255)) : [1, 1, 1]);
	const baseTexel = readTexel(pbr.baseColorTexture);
	const shadeTexel = readTexel(extension.shadeMultiplyTexture);
	const shadeFactor = extension.shadeColorFactor ?? [0, 0, 0];
	const toony = extension.shadingToonyFactor ?? 0.9;
	const shiftTexel = extension.shadingShiftTexture !== undefined ? IMAGES[extension.shadingShiftTexture.index].pixels[0] / 255 * extension.shadingShiftTexture.scale : 0;
	const dotLight = -(normal[0] * SUN_DIRECTION[0] + normal[1] * SUN_DIRECTION[1] + normal[2] * SUN_DIRECTION[2]);
	const shading = Math.max(0, Math.min(1, (dotLight + (extension.shadingShiftFactor ?? 0) + shiftTexel - (-1 + toony)) / (2 - 2 * toony)));
	const equalization = extension.giEqualizationFactor ?? 0.9;
	const matcapTexel = extension.matcapTexture !== undefined ? readTexel(extension.matcapTexture) : [0, 0, 0];
	const matcapFactor = extension.matcapFactor ?? [1, 1, 1];
	const rimColor = extension.parametricRimColorFactor ?? [0, 0, 0];
	const rimAmount = Math.pow(Math.max(0, Math.min(1, 1 - normal[2] + (extension.parametricRimLiftFactor ?? 0))), extension.parametricRimFresnelPowerFactor ?? 5);
	const rimMultiply = readTexel(extension.rimMultiplyTexture);
	const rimMix = extension.rimLightingMixFactor ?? 1;
	const emissiveTexel = readTexel(material.emissiveTexture);
	const emissiveStrength = material.extensions?.KHR_materials_emissive_strength.emissiveStrength ?? 1;
	const alpha = material.alphaMode === "BLEND" ? factor[3] : 1;
	return [0, 1, 2].map((channel) => {
		const lit = factor[channel] * baseTexel[channel];
		const shade = shadeFactor[channel] * shadeTexel[channel];
		const direct = (shade + (lit - shade) * shading) * SUN_COLOR[channel];
		const rawAmbient = GROUND_COLOR[channel] + (SKY_COLOR[channel] - GROUND_COLOR[channel]) * (normal[1] * 0.5 + 0.5);
		const uniformAmbient = (SKY_COLOR[channel] + GROUND_COLOR[channel]) / 2;
		const ambient = (rawAmbient + (uniformAmbient - rawAmbient) * equalization) * (isShadeAmbient === true ? shade : lit);
		const rim = (matcapTexel[channel] * matcapFactor[channel] + rimAmount * rimColor[channel]) * rimMultiply[channel] * (1 + (SUN_COLOR[channel] - 1) * rimMix);
		const emissive = (material.emissiveFactor ?? [0, 0, 0])[channel] * emissiveTexel[channel] * emissiveStrength;
		return { value: direct + ambient + rim + emissive, alpha: alpha };
	});
}

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const rowCount = Math.ceil(caseList.length / COLUMN_COUNT);
const plates = caseList.map((testCase, index) => ({ center: [index % COLUMN_COUNT + 0.5, rowCount - Math.floor(index / COLUMN_COUNT) - 0.5], size: 0.8, normal: testCase.normal, material: index }));
const plateSource = { plates: plates, materials: caseList.map(({ extension, material }) => createMtoonMaterial(extension, material)), images: IMAGES, extensionsUsed: ["VRMC_materials_mtoon"] };
const plateGlb = createMtoonGlb(plateSource);
const skinnedGlb = createMtoonGlb({ ...plateSource, isSkinned: true });
const OUTLINE_EXTENSION = { shadeColorFactor: [0, 0, 0], outlineColorFactor: [0, 1, 0], outlineLightingMixFactor: 0 };
// VRM 0.x 의 화면 굵기: 화면 높이 반의 20% 라 비율 0.1 이고, 거리 1 에서 멈춘다. 굵기 그림은 R 이다.
const LEGACY_OUTLINE_PROPERTIES = {
	shader: "VRM/MToon",
	floatProperties: { _OutlineWidthMode: 2, _OutlineWidth: 20, _OutlineScaledMaxDistance: 1 },
	vectorProperties: { _Color: [1, 0, 0, 1], _ShadeColor: [0, 0, 0, 1], _OutlineColor: [0, 1, 0, 1] },
	textureProperties: { _OutlineWidthTexture: 0 },
};
const outlineGlb = createMtoonGlb({
	plates: [{ center: [1, 1], size: 1, material: 0, isBox: true }, { center: [3, 1], size: 1, material: 1, isBox: true }, { center: [1, 3], size: 1, material: 2, isBox: true }, { center: [3, 3], size: 1, material: 3, isBox: true }],
	materials: [
		createMtoonMaterial({ ...OUTLINE_EXTENSION, outlineWidthMode: "worldCoordinates", outlineWidthFactor: 0.1 }, { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }),
		createMtoonMaterial({ ...OUTLINE_EXTENSION, outlineWidthMode: "screenCoordinates", outlineWidthFactor: 0.05 }, { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }),
		createMtoonMaterial({ ...OUTLINE_EXTENSION, outlineWidthMode: "worldCoordinates", outlineWidthFactor: 0.2, outlineWidthMultiplyTexture: { index: 0 } }, { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }),
		{},
	],
	images: [solidImage([255, 128, 0])],
	extensions: { VRM: { materialProperties: [{}, {}, {}, LEGACY_OUTLINE_PROPERTIES] } },
});
// 뼈대 모형의 바깥선. 0.x 의 상자는 _MainTex 의 옮김으로 그림의 오른쪽 반(초록)을 읽는다.
const RED_MATERIAL = { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } };
const shellSource = {
	plates: [{ center: [1, 1], size: 1, material: 0, isBox: true, morph: [0.3, 0.2, 0], color: [0, 0, 1, 1] }, { center: [3, 1], size: 1, material: 1, isBox: true }, { center: [1, 3], size: 1, material: 2, isBox: true }, { center: [3, 3], size: 1, material: 3, isBox: true }],
	materials: [
		createMtoonMaterial({ ...OUTLINE_EXTENSION, outlineWidthMode: "worldCoordinates", outlineWidthFactor: 0.1 }, RED_MATERIAL),
		createMtoonMaterial({ ...OUTLINE_EXTENSION, outlineWidthMode: "worldCoordinates", outlineWidthFactor: 0.2, outlineWidthMultiplyTexture: { index: 0 } }, RED_MATERIAL),
		createMtoonMaterial({ shadeColorFactor: [0, 0, 0] }, RED_MATERIAL),
		{ pbrMetallicRoughness: { baseColorTexture: { index: 1 } } },
	],
	images: [solidImage([255, 128, 0]), IMAGES[5]],
	extensions: { VRM: { materialProperties: [{}, {}, {}, {
		shader: "VRM/MToon",
		floatProperties: { _OutlineWidthMode: 1, _OutlineWidth: 10 },
		vectorProperties: { _Color: [1, 1, 1, 1], _ShadeColor: [1, 1, 1, 1], _OutlineColor: [0, 0, 1, 1], _MainTex: [0.75, 0, 0.01, 1] },
		textureProperties: { _MainTex: 1 },
	}] } },
};
const shellGlb = createMtoonGlb({ ...shellSource, isSkinned: true });
const staticShellGlb = createMtoonGlb({ ...shellSource, node: { translation: [4.5, 0.2, 0], rotation: [0, 0, Math.sin(0.05), Math.cos(0.05)], scale: [-0.9, 0.9, 0.9] } });
// 노드 번호 차례와 장면 나무의 차례가 다른 GLB. (가운데 판은 MToon 이 아닌 빛나는 재질이다)
const splitGlb = createMtoonGlb({ ...shellSource, plates: [...shellSource.plates, { center: [4.5, 2], size: 0.5, material: 4, isBox: true }], materials: [...shellSource.materials, { pbrMetallicRoughness: { baseColorFactor: [0.2, 0.1, 0.05, 1] }, emissiveFactor: [0.4, 0.2, 0.1] }], isSplit: true });
// 움직이는 텍스처. 빛남 그림이 좌표를 그대로 색으로 담은 비탈이라 화소의 색이 읽은 좌표다. (바탕과 그늘은 검정)
// - motion 은 셈할 값이다. scroll 과 rotation 은 1 초의 양(1.0 의 좌표), mask 는 마스크 값, isScrolledFirst 는 0.x 의 차례, transform 은 꼭짓점에 구워지는 옮김이다.
const RAMP_SIZE = 64;
const rampImage = { width: RAMP_SIZE, height: RAMP_SIZE, pixels: Array.from({ length: RAMP_SIZE * RAMP_SIZE }, (value, index) => [(index % RAMP_SIZE + 0.5) / RAMP_SIZE * 255, (Math.floor(index / RAMP_SIZE) + 0.5) / RAMP_SIZE * 255, 0, 255].map(Math.round)).flat() };
const MOTION_TRANSFORM = { offset: [0.35, 0.05], rotation: 0.3, scale: [0.7, 0.9] };
const createRampMaterial = (extension, transform) => {
	return createMtoonMaterial({ shadeColorFactor: [0, 0, 0], ...extension }, { pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1] }, emissiveFactor: [1, 1, 1], emissiveTexture: { index: 0, ...(transform !== undefined ? { extensions: { KHR_texture_transform: transform } } : {}) } });
};
const createLegacyRamp = (floatProperties, textureProperties = {}) => {
	return { shader: "VRM/MToon", floatProperties: floatProperties, vectorProperties: { _Color: [0, 0, 0, 1], _ShadeColor: [0, 0, 0, 1], _EmissionColor: [1, 1, 1, 1] }, textureProperties: { _EmissionMap: 0, ...textureProperties } };
};
const motionList = [
	{ name: "돌림", material: createRampMaterial({ uvAnimationRotationSpeedFactor: 0.6 }), motion: { rotation: 0.6 } },
	{ name: "옮김이 구워진 돌림과 흐름", material: createRampMaterial({ uvAnimationRotationSpeedFactor: 0.6, uvAnimationScrollXSpeedFactor: 0.1, uvAnimationScrollYSpeedFactor: -0.05 }, MOTION_TRANSFORM), motion: { rotation: 0.6, scroll: [0.1, -0.05], transform: MOTION_TRANSFORM } },
	{ name: "마스크 B", material: createRampMaterial({ uvAnimationRotationSpeedFactor: 1, uvAnimationScrollXSpeedFactor: 0.2, uvAnimationMaskTexture: { index: 1 } }), motion: { rotation: 1, scroll: [0.2, 0], mask: 102 / 255 } },
	{ name: "0.x 의 흐른 다음 돌림", material: {}, legacy: createLegacyRamp({ _UvAnimScrollX: 0.1, _UvAnimScrollY: 0.15, _UvAnimRotation: 0.1 }), motion: { rotation: Math.PI * 0.2, scroll: [0.1, -0.15], isScrolledFirst: true } },
	{ name: "0.x 의 마스크 R", material: {}, legacy: createLegacyRamp({ _UvAnimRotation: 0.1 }, { _UvAnimMaskTexture: 1 }), motion: { rotation: Math.PI * 0.2, mask: 204 / 255 } },
];
const motionGlb = createMtoonGlb({
	plates: motionList.map((entry, index) => ({ center: [index + 0.5, 0.5], size: 0.8, material: index })),
	materials: motionList.map(({ material }) => material),
	images: [rampImage, { width: 1, height: 1, pixels: [204, 0, 102, 255] }],
	textures: [{ source: 0, sampler: 0 }, { source: 1 }],
	samplers: [{ wrapS: 33071, wrapT: 33071 }],
	extensions: { VRM: { materialProperties: motionList.map(({ legacy }) => legacy ?? {}) } },
});
const MOTION_TIME_LIST = [1, 25];
const MOTION_POINT_LIST = [[0.3, 0.3], [0.7, 0.3], [0.5, 0.5], [0.35, 0.65], [0.6, 0.72], [0.45, 0.55]]; // 판 안의 자리. (칸의 왼쪽 아래부터)
// 시각 time 에 처음 좌표 (u, v) 가 읽는 좌표.
const readMovedUv = (u, v, { rotation, scroll = [0, 0], mask = 1, isScrolledFirst = false, transform = { offset: [0, 0], rotation: 0, scale: [1, 1] } }, time) => {
	const angle = rotation * time * mask;
	const amount = scroll.map((speed) => speed * time * mask);
	const [startU, startV] = isScrolledFirst ? [u + amount[0] - 0.5, v + amount[1] - 0.5] : [u - 0.5, v - 0.5];
	const turned = [Math.cos(angle) * startU + Math.sin(angle) * startV + 0.5, Math.cos(angle) * startV - Math.sin(angle) * startU + 0.5];
	const [movedU, movedV] = isScrolledFirst ? turned : [turned[0] + amount[0], turned[1] + amount[1]];
	const [scaledU, scaledV] = [movedU * transform.scale[0], movedV * transform.scale[1]];
	return [Math.cos(transform.rotation) * scaledU - Math.sin(transform.rotation) * scaledV + transform.offset[0], Math.sin(transform.rotation) * scaledU + Math.cos(transform.rotation) * scaledV + transform.offset[1]];
};
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript" };
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	const memoryTable = { "/plates.glb": plateGlb, "/skinned.glb": skinnedGlb, "/outline.glb": outlineGlb, "/motion.glb": motionGlb, "/shell.glb": shellGlb, "/staticshell.glb": staticShellGlb, "/split.glb": splitGlb };
	if (memoryTable[requestPath] !== undefined) {
		response.writeHead(200, { "Content-Type": "model/gltf-binary" });
		response.end(Buffer.from(memoryTable[requestPath]));
		return;
	}
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>glbmtoon</title><link rel=\"icon\" href=\"data:,\"><body></body>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");

//==============================================================================
// 페이지에서 도는 시험. (판 가운데의 화소와 바깥선이 든 줄을 돌려준다)
//==============================================================================
async function runPageTest({ columnCount, rowCount, plateCount, light, colorSpace, motionCount, motionTimes, motionPoints }) {
	const { ToonRenderer, DrawQueue3D, MtoonMaterialSet, SkinnedModel, Matrix4, Vector3, readGlbArrays } = await import("/import.js");
	const CELL = 40;
	const canvas = Object.assign(document.createElement("canvas"), { width: columnCount * CELL, height: rowCount * CELL });
	const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
	const renderer = new ToonRenderer(gl, { colorSpace: colorSpace });
	const errorList = [];
	const checkError = (name) => {
		for (let error = gl.getError(); error !== gl.NO_ERROR; error = gl.getError()) {
			errorList.push(name + " 0x" + error.toString(16));
		}
	};
	const environment = renderer.getLightSet().getLightEnvironment();
	const setLight = (scale) => environment.setLight(light.sunDirection, light.sunColor.map((value) => value * scale), light.skyColor, light.groundColor);
	const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	const drawQueue = (queue, width, height) => {
		gl.viewport(0, 0, width * CELL, height * CELL);
		gl.clearColor(0, 0, 0, 1);
		gl.clearDepth(1);
		gl.depthMask(true);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		queue.drawWithMatrices(renderer, viewMatrix, Matrix4.createOrthographic(0, width, 0, height, 0.1, 20));
		const pixels = new Uint8Array(width * height * CELL * CELL * 4);
		gl.readPixels(0, 0, width * CELL, height * CELL, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return (x, y) => [...pixels.subarray((Math.floor(y * CELL) * width * CELL + Math.floor(x * CELL)) * 4, (Math.floor(y * CELL) * width * CELL + Math.floor(x * CELL)) * 4 + 3)];
	};
	const drawScene = (mesh, materialSet, width, height) => {
		const queue = new DrawQueue3D();
		for (const drawOptions of materialSet.getDrawOptionsList()) {
			queue.addMesh(mesh, Matrix4.createIdentity(), drawOptions);
		}
		return drawQueue(queue, width, height);
	};
	// 뼈대 모형. 드로어블은 프리미티브의 차례라 재질 범위와 하나씩 짝이다. 번호 자리는 드로어블의 것이라 빼고, 꼭짓점 색에 없는 바탕색은 틴트로 준다.
	const drawSkinnedScene = async (address) => {
		const arrayBuffer = await (await fetch(address)).arrayBuffer();
		const skinnedModel = await SkinnedModel.loadFromBytes(gl, arrayBuffer, null, colorSpace);
		skinnedModel.update(0);
		const materialSet = await MtoonMaterialSet.loadForSkinnedModel(renderer, arrayBuffer);
		const queue = new DrawQueue3D();
		queue.addSkinnedModel(skinnedModel, Matrix4.createIdentity(), {}, materialSet.getDrawableOptionsList());
		const colors = readPlates(drawQueue(queue, columnCount, rowCount), -0.2);
		materialSet.destroy();
		return { drawableCount: skinnedModel.getDrawableList().length, colors: colors };
	};
	// 뼈대 모형의 바깥선을 readGlbArrays 로 읽은 같은 모형과 화소마다 견준다. (poseEvent 가 노드의 바인드 값을 바꾼 자세, 관절 행렬은 뼈대 모형의 것을 같이 쓴다)
	const compareShellScene = async (address, poseEvent, morphWeight) => {
		const arrayBuffer = await (await fetch(address)).arrayBuffer();
		const arrays = readGlbArrays(arrayBuffer, null, colorSpace, { isMtoonFollowed: true });
		const mesh = renderer.createMesh(arrays);
		const materialSet = await MtoonMaterialSet.load(renderer, arrayBuffer, arrays.materialRanges);
		const skinnedModel = await SkinnedModel.loadFromBytes(gl, arrayBuffer, null, colorSpace, { isMtoonFollowed: true });
		const plainModel = await SkinnedModel.loadFromBytes(gl, arrayBuffer, null, colorSpace);
		// 껍데기의 바이트. (꼭짓점마다 여섯 수, 번호마다 4, 노멀 델타가 있는 모프는 몸과 같은 크기의 텍스처 하나 더, MToon 이 읽지 않는 꼭짓점 색은 꼭짓점마다 4 가 빠진다)
		const shellByteCount = skinnedModel.getDrawableList().filter((drawable) => drawable.mesh.outlineIndexCount > 0).reduce((sum, drawable) => {
			return sum + drawable.vertexCount * 24 + drawable.mesh.outlineIndexCount * 4 + drawable.morphTextureWidth * drawable.morphRowsPerTarget * 2 * drawable.morphTargetList.length * 16;
		}, 0);
		const colorByteCount = plainModel.getDrawableList().filter((drawable) => drawable.mesh.hasVertexColor).reduce((sum, drawable) => sum + drawable.vertexCount * 4, 0);
		const byteDifference = skinnedModel.getAsset().getGpuByteCount() - plainModel.getAsset().getGpuByteCount() + colorByteCount - shellByteCount;
		const plainShellCount = plainModel.getDrawableList().filter((drawable) => drawable.mesh.outlineVertexArray !== null).length;
		plainModel.destroy();
		const poseValues = skinnedModel.getNodeList().flatMap((node) => {
			const values = { name: node.name, translation: [...node.baseTranslation], rotation: [node.baseRotation.x, node.baseRotation.y, node.baseRotation.z, node.baseRotation.w], scale: [...node.baseScale] };
			poseEvent(values);
			return [...values.translation, ...values.rotation, ...values.scale];
		});
		skinnedModel.applyPose(poseValues);
		skinnedModel.setMorphWeight("raise", morphWeight);
		const drawableSet = await MtoonMaterialSet.loadForSkinnedModel(renderer, arrayBuffer);
		const readPixels = (queue) => {
			drawQueue(queue, 5, 4);
			const pixels = new Uint8Array(5 * 4 * CELL * CELL * 4);
			gl.readPixels(0, 0, 5 * CELL, 4 * CELL, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const skinnedQueue = new DrawQueue3D();
		skinnedQueue.addSkinnedModel(skinnedModel, Matrix4.createIdentity(), {}, drawableSet.getDrawableOptionsList());
		const skinnedPixels = readPixels(skinnedQueue);
		const image = canvas.toDataURL("image/png");
		const meshQueue = new DrawQueue3D();
		const poseOptions = mesh.isSkinned ? { jointMatrices: skinnedModel.getSkinList()[0].jointMatrixArray } : {};
		for (const drawOptions of materialSet.getDrawOptionsList()) {
			meshQueue.addMesh(mesh, Matrix4.createIdentity(), { ...drawOptions, ...poseOptions, morphWeights: [morphWeight] });
		}
		const meshPixels = readPixels(meshQueue);
		const emissiveOffset = (2 * CELL * 5 * CELL + 4.5 * CELL) * 4;
		const result = { emissiveColor: [...skinnedPixels.subarray(emissiveOffset, emissiveOffset + 3)], byteDifference: byteDifference, plainShellCount: plainShellCount, maximumDifference: 0, greenCount: 0, greenTop: 0, blueCount: 0, legacyColor: null, image: image };
		for (let offset = 0; offset < meshPixels.length; offset += 4) {
			for (let channel = 0; channel < 3; ++channel) {
				result.maximumDifference = Math.max(result.maximumDifference, Math.abs(meshPixels[offset + channel] - skinnedPixels[offset + channel]));
			}
			const [red, green, blue] = skinnedPixels.subarray(offset, offset + 3);
			const x = offset / 4 % (5 * CELL);
			const y = Math.floor(offset / 4 / (5 * CELL));
			if (green === 255 && red === 0 && blue === 0) {
				result.greenCount += 1;
				result.greenTop = Math.max(result.greenTop, y);
			}
			result.blueCount += blue === 255 && red === 0 && green === 0 ? 1 : 0;
			if (x === 3 * CELL && y === 3 * CELL) {
				result.legacyColor = [red, green, blue];
			}
		}
		// 인스턴스는 껍데기를 나눠 쓰고 마지막 것을 지울 때 함께 지워진다.
		const instanceModel = skinnedModel.createInstance();
		const { outlineVertexArray } = instanceModel.getDrawableList()[0].mesh;
		skinnedModel.destroy();
		const isShellShared = gl.isVertexArray(outlineVertexArray);
		instanceModel.destroy();
		result.isShellReleased = isShellShared && !gl.isVertexArray(outlineVertexArray);
		renderer.deleteMesh(mesh);
		materialSet.destroy();
		drawableSet.destroy();
		result.isDrawableListReleased = drawableSet.getDrawableOptionsList().length === 0;
		return result;
	};
	const loadScene = async (address) => {
		const arrayBuffer = await (await fetch(address)).arrayBuffer();
		const arrays = readGlbArrays(arrayBuffer, null, renderer.getColorSpace(), { isMtoonFollowed: true });
		return { mesh: renderer.createMesh(arrays), materialSet: await MtoonMaterialSet.load(renderer, arrayBuffer, arrays.materialRanges) };
	};
	setLight(1);
	const plateScene = await loadScene("/plates.glb");
	const readPlates = (readPixel, offset = 0) => Array.from({ length: plateCount }, (value, index) => readPixel(index % columnCount + 0.5 + offset, rowCount - Math.floor(index / columnCount) - 0.5));
	checkError("짓기");
	plateScene.materialSet.update(0);
	const plateColors = readPlates(drawScene(plateScene.mesh, plateScene.materialSet, columnCount, rowCount), -0.2);
	checkError("판");
	const skinnedResult = await drawSkinnedScene("/skinned.glb");
	checkError("뼈대 모형");
	const bendEvent = (values) => {
		if (values.name === "bend") {
			values.translation = [40, 20, 0]; // 0.01 배의 본이라 0.4, 0.2 다.
			values.rotation = [0, 0, Math.sin(0.1), Math.cos(0.1)];
		}
	};
	const shellResults = {
		rest: await compareShellScene("/shell.glb", () => {}, 0),
		bent: await compareShellScene("/shell.glb", bendEvent, 0),
		morphed: await compareShellScene("/shell.glb", bendEvent, 0.8),
		mirrored: await compareShellScene("/staticshell.glb", () => {}, 0.8),
		split: await compareShellScene("/split.glb", () => {}, 0),
	};
	checkError("뼈대 모형의 바깥선");
	plateScene.materialSet.update(2);
	const scrolledColors = readPlates(drawScene(plateScene.mesh, plateScene.materialSet, columnCount, rowCount), -0.2);
	setLight(0.5);
	plateScene.materialSet.update(0);
	const dimColors = readPlates(drawScene(plateScene.mesh, plateScene.materialSet, columnCount, rowCount), -0.2);
	checkError("빛 바꾸기");
	setLight(1);
	const outlineScene = await loadScene("/outline.glb");
	outlineScene.materialSet.updateScreenOutline(2, 2 * Math.atan(1)); // 보이는 높이 4.
	const readOutlinePixel = drawScene(outlineScene.mesh, outlineScene.materialSet, columnCount, rowCount);
	const readWidth = (startX, y) => {
		let count = 0;
		for (let x = startX + 0.5 / CELL; x < startX + 0.5; x += 1 / CELL) {
			const [red, green] = readOutlinePixel(x, y);
			count += green > 200 && red < 50 ? 1 : 0;
		}
		return count;
	};
	const outlineWidths = [readWidth(0, 1), readWidth(2, 1), readWidth(0, 3), readWidth(2, 3)];
	const outlineColors = [readOutlinePixel(0.46, 1), readOutlinePixel(1, 1)];
	checkError("바깥선");
	const motionScene = await loadScene("/motion.glb");
	let motionTime = 0;
	const motionColors = motionTimes.map((time) => {
		// 프레임으로 나눠 갱신한다. (접는 자리를 여러 번 지난다)
		const stepCount = Math.round((time - motionTime) * 8);
		for (let step = 0; step < stepCount; ++step) {
			motionScene.materialSet.update(0.125);
		}
		motionTime = time;
		const readPixel = drawScene(motionScene.mesh, motionScene.materialSet, columnCount, rowCount);
		return Array.from({ length: motionCount }, (value, index) => motionPoints.map(([x, y]) => readPixel(index + x, y)));
	});
	const motionGivenList = motionScene.materialSet.getDrawOptionsList().map((drawOptions) => drawOptions.uvMotion !== undefined);
	const motionMask = motionScene.materialSet.getDrawOptionsList()[2].uvMotion.maskTexture;
	const isMotionMaskBefore = gl.isTexture(motionMask);
	motionScene.materialSet.destroy();
	const isMotionMaskReleased = isMotionMaskBefore && !gl.isTexture(motionMask);
	checkError("텍스처의 움직임");
	const textureList = plateScene.materialSet.getDrawOptionsList().map((drawOptions) => drawOptions.shadeColorTexture).filter((texture) => texture !== undefined);
	const isTextureBefore = textureList.length > 0 && textureList.every((texture) => gl.isTexture(texture));
	plateScene.materialSet.destroy();
	outlineScene.materialSet.destroy();
	const isTextureAfter = textureList.some((texture) => gl.isTexture(texture));
	checkError("지우기");
	return { motionColors, isMotionGiven: motionGivenList.every((isGiven) => isGiven), isMotionMaskReleased, plateColors, skinnedResult, shellResults, scrolledColors, dimColors, outlineWidths, outlineColors, isTextureBefore, isTextureAfter, errorList, image: canvas.toDataURL("image/png") };
}

const browser = await launchBrowser(puppeteer, { executablePath: executablePath, headless: true, args: ["--no-sandbox", "--mute-audio"] });
try {
	const page = await browser.newPage();
	const messageList = [];
	// 소프트웨어 GL 은 readPixels 마다 성능 알림을 찍는다.
	page.on("console", (message) => messageList.push(...[message.text()].filter((text) => !text.includes("GPU stall due to ReadPixels"))));
	page.on("pageerror", (error) => messageList.push(String(error)));
	await gotoPage(page, `http://127.0.0.1:${server.address().port}/`);
	for (const [colorSpace, curve] of Object.entries(CURVE_TABLE)) {
		const result = await page.evaluate(runPageTest, { columnCount: COLUMN_COUNT, rowCount: rowCount, plateCount: caseList.length, colorSpace: colorSpace, motionCount: motionList.length, motionTimes: MOTION_TIME_LIST, motionPoints: MOTION_POINT_LIST, light: { sunDirection: SUN_DIRECTION, sunColor: SUN_COLOR, skyColor: SKY_COLOR, groundColor: GROUND_COLOR } });
		if (process.env.VANILLA_CAPTURE_PATH !== undefined && colorSpace === "gamma") {
			fs.writeFileSync(process.env.VANILLA_CAPTURE_PATH, Buffer.from(result.image.split(",")[1], "base64"));
			for (const [name, shellResult] of Object.entries(result.shellResults)) {
				fs.writeFileSync(process.env.VANILLA_CAPTURE_PATH.replace(/\.png$/, "") + `_shell_${name}.png`, Buffer.from(shellResult.image.split(",")[1], "base64"));
			}
		}
		caseList.forEach((testCase, index) => {
			if (testCase.isSkipped === true) {
				return;
			}
			readExpectedColor(testCase, curve).forEach(({ value, alpha }, channel) => {
				// 비치는 판은 검은 바닥에 미리 곱한 알파로 섞는다. (섞기는 화면의 sRGB 값에서 일어난다)
				const expected = curve.encode(Math.max(0, Math.min(1, value))) * alpha * 255;
				checkNear(result.plateColors[index][channel], expected, 3, `${colorSpace} ${testCase.name} [${channel}]`);
			});
		});
		check(result.skinnedResult.drawableCount === caseList.length, `뼈대 모형의 드로어블 ${result.skinnedResult.drawableCount}`);
		caseList.forEach((testCase, index) => {
			result.plateColors[index].forEach((value, channel) => checkNear(result.skinnedResult.colors[index][channel], value, 1, `${colorSpace} 뼈대 모형 ${testCase.name} [${channel}]`));
		});
		for (const [name, shellResult] of Object.entries(result.shellResults)) {
			const { image, ...values } = shellResult;
			console.log(`${colorSpace} 뼈대 모형의 바깥선 ${name}: ${JSON.stringify(values)}`);
			check(shellResult.maximumDifference <= 1, `${colorSpace} ${name}: readGlbArrays 의 껍데기와 다른 화소 ${shellResult.maximumDifference}`);
			check(shellResult.greenCount > 100 && shellResult.blueCount > 50, `${colorSpace} ${name}: 바깥선이 보임`);
			check(shellResult.byteDifference === 0 && shellResult.plainShellCount === 0, `${colorSpace} ${name}: 켜지 않은 모형에는 껍데기가 없음`);
			check(shellResult.isDrawableListReleased, `${colorSpace} ${name}: 드로어블마다의 꼴을 비움`);
			check(shellResult.isShellReleased, `${colorSpace} ${name}: 껍데기를 나눠 쓰고 지움`);
		}
		// 위쪽 본이 오른쪽과 위로 움직이면 바깥선의 맨 위도 따라 올라간다. (0.2 월드가 8 화소, 돌림으로 더 오른다) 모프는 거기서 더 올린다.
		check(result.shellResults.bent.greenTop >= result.shellResults.rest.greenTop + 8, `바깥선이 뼈대를 따름 ${result.shellResults.rest.greenTop} -> ${result.shellResults.bent.greenTop}`);
		check(result.shellResults.morphed.greenCount !== result.shellResults.bent.greenCount, "바깥선이 모프를 따름");
		check(result.shellResults.rest.legacyColor[1] > 100 && result.shellResults.rest.legacyColor[0] < 40, `0.x 의 _MainTex 옮김 ${result.shellResults.rest.legacyColor}`);
		check(result.shellResults.split.emissiveColor[0] > result.shellResults.split.emissiveColor[1] && result.shellResults.split.emissiveColor[1] > 60, `MToon 이 아닌 재질의 빛남 ${result.shellResults.split.emissiveColor}`);
		motionList.forEach(({ name, motion }, index) => {
			let checkedCount = 0;
			MOTION_TIME_LIST.forEach((time, timeIndex) => {
				MOTION_POINT_LIST.forEach(([x, y], pointIndex) => {
					// 화소 가운데의 처음 좌표. (판은 0.8 이고 V 는 아래로 자란다)
					const [startU, startV] = [(Math.floor(x * 40) + 0.5) / 40, (Math.floor(y * 40) + 0.5) / 40].map((value) => (value - 0.1) / 0.8);
					const [u, v] = readMovedUv(startU, 1 - startV, motion, time);
					if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) {
						return;
					}
					checkedCount += 1;
					const color = result.motionColors[timeIndex][index][pointIndex];
					checkNear(color[0], u * 255, 3, `${colorSpace} ${name} ${time} 초 자리 ${pointIndex} 의 u`);
					checkNear(color[1], v * 255, 3, `${colorSpace} ${name} ${time} 초 자리 ${pointIndex} 의 v`);
				});
			});
			check(checkedCount >= 5, `${colorSpace} ${name}: 견준 자리 ${checkedCount}`);
		});
		check(result.isMotionGiven && result.isMotionMaskReleased, `${colorSpace} 움직임의 꼴을 주고 마스크를 지움`);
		const scrolledIndex = caseList.length - 1;
		const [red, green] = result.plateColors[scrolledIndex];
		const [scrolledRed, scrolledGreen] = result.scrolledColors[scrolledIndex];
		check(red > green && scrolledGreen > scrolledRed, `텍스처 흐름 (${result.plateColors[scrolledIndex]} -> ${result.scrolledColors[scrolledIndex]})`);
		check(result.dimColors[0][0] < result.plateColors[0][0] - 20, `기본 빛 따라가기 (${result.plateColors[0]} -> ${result.dimColors[0]})`);
		// 월드 1 이 40 화소다. 굵기는 0.1, 높이 4 의 화면에서 비율 0.05 인 0.2, 0.2 에 굵기 그림의 G 128 / 255 를 곱한 0.1 이다. 넷째(0.x)는 거리 2 가 1 로 막혀 높이 2 의 비율 0.1 인 0.2 다.
		// 껍데기는 모서리에서 세 면의 노멀을 평균한 쪽으로 굵기 / MINIMUM_OUTLINE_MITER_COSINE(0.85) 만큼 밀려, 면에서는 굵기 x 0.68 만큼 떨어진다.
		const expectedWidths = [0.1, 0.2, 0.2 * 128 / 255, 0.2].map((width) => Math.round(width * 40 / Math.sqrt(3) / 0.85));
		console.log("바깥선 폭(화소): " + result.outlineWidths.join(", ") + ", 색 " + JSON.stringify(result.outlineColors));
		expectedWidths.forEach((width, index) => check(result.outlineWidths[index] === width, `바깥선 폭 ${index}: ${result.outlineWidths[index]} (바란 것 ${width})`));
		check(result.outlineColors[0].join() === "0,255,0", `바깥선 색 ${result.outlineColors[0]}`);
		check(result.isTextureBefore && !result.isTextureAfter, "destroy 가 지은 텍스처를 지움");
		check(result.errorList.length === 0, "GL 오류 없음: " + result.errorList.join(", "));
	}
	check(messageList.length === 0, "콘솔에 찍힌 것 없음: " + messageList.join(" | "));
}
finally {
	await browser.close();
	server.close();
}

finish("GLB 의 MToon 그리기");

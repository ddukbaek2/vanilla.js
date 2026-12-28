//==============================================================================
// 셰이더 키워드 낱말 시험. (node tests/graphics3d/shaderkeywordword.test.mjs)
// - 러스트 판 짝: src/graphics3d/shader.rs 의 시험 keyword_words. (같은 값을 본다)
// - 재질 낱말의 남긴 비트(툰의 LOD 교차 페이드 14, 모프 30)를 키워드가 건너뛰는지, 지금 툰 그리기 갈래 29 개가 비트 0 ~ 13, 15 ~ 29 인지 본다. (더하는 갈래 shadeGrade, maximumBrightness, vertexShade, sunOverride, rampRowControl, matcapTransform, matcapNormalTexture, hatching, parallax, emissionAnimation, dissolve, characterShadow, shadowExtinction, surfaceCoverage, uvMotion 이 14 를 건너뜀)
// - 툰 빛 갈래 22 개가 비트 0 ~ 21 인지(더하는 갈래 rampRows 12, specularRamp 13, rimShade 14, backlight 15, environmentDiffuse 16, lightProbeDiffuse 17, lightmapDiffuse 18, lightmapDirection 19, ambientOcclusionColor 20, rimLift 21), 같은 이름의 샘플러 칸(컨트롤 텍스처)을 한 번만 세는지 본다.
// - 재질 낱말 31 비트, 장면 낱말 22 비트가 차면 셰이더를 지을 때 던지는지 본다. (말없이 32 비트를 넘지 않는다)
// - 두 낱말을 엮은 변형 열쇠(Shader.readVariantKey)가 가장 큰 값(2^53 - 1)까지 되풀리는지, 품질 덜기 값이 같은 꼴인지 본다.
//==============================================================================
import { Shader, ShaderLibrary, ShaderPass } from "../../src/graphics3d/shader.js";
import { ToonRenderer } from "../../src/graphics3d/toon/toonrenderer.js";
import { check, checkEqual, finish } from "../testcheck.mjs";

const LOD_FADE_BIT = 16384;
const MORPH_BIT = 1073741824;

// 이름 count 개. (prefix0, prefix1, ...)
function createNameList(prefix, count) {
	return Array.from({ length: count }, (value, index) => prefix + index);
}

// 소스를 내지 않는 셰이더 짓기.
function createShader(materialCount, sceneCount, reservedMask) {
	return new Shader({ name: "test/keywordword", passList: [ShaderPass.forward], materialKeywordList: createNameList("material", materialCount), sceneKeywordList: createNameList("scene", sceneCount), reservedMaterialKeywordMask: reservedMask, composeSources: () => null });
}

// 1. 툰 셰이더: 앞 그리기 갈래 14 개는 비트 0 ~ 13 그대로, 더하는 갈래 열다섯은 남긴 비트 14 를 건너뛴 15 ~ 29. 남긴 비트는 LOD 교차 페이드와 모프.
const toonShader = ShaderLibrary.find("vanilla/toon");
const toonDrawList = toonShader.getMaterialKeywordList();
checkEqual(toonDrawList.length, 29, "툰 그리기 갈래 수");
for (let index = 0; index < 14; ++index) {
	checkEqual(toonShader.readMaterialKeywordBit(toonDrawList[index]), 2 ** index, "툰 그리기 갈래 " + toonDrawList[index] + " 비트");
}
checkEqual(toonDrawList.slice(14).join(","), "shadeGrade,maximumBrightness,vertexShade,sunOverride,rampRowControl,matcapTransform,matcapNormalTexture,hatching,parallax,emissionAnimation,dissolve,characterShadow,shadowExtinction,surfaceCoverage,uvMotion", "툰 더하는 갈래 이름");
checkEqual(toonShader.readMaterialKeywordBit("shadeGrade"), 32768, "툰 shadeGrade 비트 15");
checkEqual(toonShader.readMaterialKeywordBit("maximumBrightness"), 65536, "툰 maximumBrightness 비트 16");
checkEqual(toonShader.readMaterialKeywordBit("vertexShade"), 131072, "툰 vertexShade 비트 17");
checkEqual(toonShader.readMaterialKeywordBit("sunOverride"), 262144, "툰 sunOverride 비트 18");
checkEqual(toonShader.readMaterialKeywordBit("rampRowControl"), 524288, "툰 rampRowControl 비트 19");
checkEqual(toonShader.readMaterialKeywordBit("matcapTransform"), 1048576, "툰 matcapTransform 비트 20");
checkEqual(toonShader.readMaterialKeywordBit("matcapNormalTexture"), 2097152, "툰 matcapNormalTexture 비트 21");
checkEqual(toonShader.readMaterialKeywordBit("hatching"), 4194304, "툰 hatching 비트 22");
checkEqual(toonShader.readMaterialKeywordBit("parallax"), 8388608, "툰 parallax 비트 23");
checkEqual(toonShader.readMaterialKeywordBit("emissionAnimation"), 16777216, "툰 emissionAnimation 비트 24");
checkEqual(toonShader.readMaterialKeywordBit("dissolve"), 33554432, "툰 dissolve 비트 25");
checkEqual(toonShader.readMaterialKeywordBit("characterShadow"), 67108864, "툰 characterShadow 비트 26");
checkEqual(toonShader.readMaterialKeywordBit("shadowExtinction"), 134217728, "툰 shadowExtinction 비트 27");
checkEqual(toonShader.readMaterialKeywordBit("surfaceCoverage"), 268435456, "툰 surfaceCoverage 비트 28");
checkEqual(toonShader.readMaterialKeywordBit("uvMotion"), 536870912, "툰 uvMotion 비트 29");
checkEqual(toonShader.getFullMaterialKeywordMask(), 16383 + 32768 + 65536 + 131072 + 262144 + 524288 + 1048576 + 2097152 + 4194304 + 8388608 + 16777216 + 33554432 + 67108864 + 134217728 + 268435456 + 536870912, "툰 그리기 갈래 모두");
checkEqual(toonShader.getSceneKeywordList().slice(12).join(","), "rampRows,specularRamp,rimShade,backlight,environmentDiffuse,lightProbeDiffuse,lightmapDiffuse,lightmapDirection,ambientOcclusionColor,rimLift", "툰 빛 더하는 갈래 이름");
checkEqual(toonShader.readSceneKeywordBit("rampRows"), 4096, "툰 rampRows 빛 비트 12");
checkEqual(toonShader.readSceneKeywordBit("specularRamp"), 8192, "툰 specularRamp 빛 비트 13");
checkEqual(toonShader.readSceneKeywordBit("rimShade"), 16384, "툰 rimShade 빛 비트 14");
checkEqual(toonShader.readSceneKeywordBit("backlight"), 32768, "툰 backlight 빛 비트 15");
checkEqual(toonShader.readSceneKeywordBit("environmentDiffuse"), 65536, "툰 environmentDiffuse 빛 비트 16");
checkEqual(toonShader.readSceneKeywordBit("lightProbeDiffuse"), 131072, "툰 lightProbeDiffuse 빛 비트 17");
checkEqual(toonShader.readSceneKeywordBit("lightmapDiffuse"), 262144, "툰 lightmapDiffuse 빛 비트 18");
checkEqual(toonShader.readSceneKeywordBit("lightmapDirection"), 524288, "툰 lightmapDirection 빛 비트 19");
checkEqual(toonShader.readSceneKeywordBit("ambientOcclusionColor"), 1048576, "툰 ambientOcclusionColor 빛 비트 20");
checkEqual(toonShader.readSceneKeywordBit("rimLift"), 2097152, "툰 rimLift 빛 비트 21");
checkEqual(toonShader.getFullSceneKeywordMask(), 4194303, "툰 빛 갈래 모두");
// 같은 이름의 샘플러 칸은 한 번 센다. (컨트롤 텍스처를 머리카락 이동과 램프 줄 고르기가 같이 쓴다)
checkEqual(toonShader.readSamplerCount(-1, -1), 18, "툰 내장 샘플러 수 (모두 켬, 매트캡 전용 노멀 맵과 해칭 무늬와 라이트맵 둘과 움직임 마스크까지, 시차는 컨트롤 텍스처를 같이 씀)");
checkEqual(toonShader.readSamplerNameList(-1, -1).filter((name) => name === "controlTexture").length, 1, "컨트롤 텍스처는 이름 목록에 한 번");
checkEqual(toonShader.readSamplerCount(toonShader.readMaterialKeywordBit("rampRowControl"), toonShader.readSceneKeywordBit("rampRows")), 1, "램프 줄 고르기만 켜면 컨트롤 텍스처 하나");
checkEqual(toonShader.readSamplerCount(toonShader.readMaterialKeywordBit("rampRowControl"), 0), 0, "램프 줄이 없으면 컨트롤 텍스처를 쓰지 않음");
checkEqual(toonShader.readSamplerCount(toonShader.readMaterialKeywordBit("matcapNormalTexture"), 0), 0, "매트캡이 없으면 매트캡 전용 노멀 맵을 쓰지 않음");
checkEqual(toonShader.readSamplerNameList(toonShader.readMaterialKeywordBit("matcap") | toonShader.readMaterialKeywordBit("matcapNormalTexture"), 0).join(","), "matcapTexture,matcapNormalTexture", "매트캡과 매트캡 전용 노멀 맵");
checkEqual(toonShader.readSamplerNameList(toonShader.readMaterialKeywordBit("hatching") | toonShader.readMaterialKeywordBit("parallax"), 0).join(","), "hatchingTexture,controlTexture", "해칭 무늬와 시차의 컨트롤 텍스처");
checkEqual(toonShader.readSamplerCount(toonShader.readMaterialKeywordBit("parallax") | toonShader.readMaterialKeywordBit("hairShiftTexture") | toonShader.readMaterialKeywordBit("hairHighlight"), 0), 1, "시차와 머리카락 이동은 컨트롤 텍스처 하나");
checkEqual(toonShader.readSamplerNameList(toonShader.readMaterialKeywordBit("dissolve") | toonShader.readMaterialKeywordBit("parallax"), 0).join(","), "controlTexture", "디졸브와 시차는 컨트롤 텍스처 하나");
checkEqual(toonShader.readSamplerCount(toonShader.readMaterialKeywordBit("emissionAnimation"), 0), 0, "빛남 애니메이션은 샘플러를 더하지 않음");
checkEqual(toonShader.readSamplerCount(toonShader.readMaterialKeywordMask(["shadow", "characterShadow", "shadowExtinction"]), 0), 1, "캐릭터 그림자 칸과 그림자 꿰뚫음은 해 그림자 샘플러 하나를 같이 씀");
checkEqual(toonShader.getReservedMaterialKeywordMask(), LOD_FADE_BIT + MORPH_BIT, "툰 남긴 비트");

// 2. 남긴 비트를 건너뛴 자리: 키워드 29 개면 비트 0 ~ 13, 15 ~ 29 를 받는다.
const wideShader = createShader(29, 22, LOD_FADE_BIT | MORPH_BIT);
checkEqual(wideShader.readMaterialKeywordBit("material13"), 8192, "열넷째 키워드는 비트 13");
checkEqual(wideShader.readMaterialKeywordBit("material14"), 32768, "열다섯째 키워드는 남긴 비트 14 를 건너뛰어 비트 15");
checkEqual(wideShader.readMaterialKeywordBit("material28"), 536870912, "스물아홉째 키워드는 비트 29");
checkEqual(wideShader.getFullMaterialKeywordMask(), (2 ** 31 - 1) - LOD_FADE_BIT - MORPH_BIT, "키워드 29 개를 모두 켠 낱말");
checkEqual(wideShader.getFullMaterialKeywordMask() & (LOD_FADE_BIT | MORPH_BIT), 0, "키워드 비트는 남긴 비트와 겹치지 않음");
checkEqual(wideShader.readSceneKeywordBit("scene21"), 2097152, "스물둘째 장면 키워드는 비트 21");
checkEqual(wideShader.readDisabledKeywordList(wideShader.getFullMaterialKeywordMask() & ~32768, -1).join(","), "material14", "끈 키워드 하나만 지울 갈래");
checkEqual(wideShader.readDisabledKeywordList(LOD_FADE_BIT | MORPH_BIT, 0).length, 29 + 22, "남긴 비트만 켠 낱말은 모든 키워드를 지움");

// 3. 낱말에 담기지 않으면 지을 때 던진다.
const isThrown = (callback) => {
	try {
		callback();
	}
	catch (error) {
		return true;
	}
	return false;
};
check(isThrown(() => createShader(30, 0, LOD_FADE_BIT | MORPH_BIT)), "남긴 비트 둘에 키워드 30 개는 던짐");
check(!isThrown(() => createShader(31, 0, 0)), "남긴 비트 없이 키워드 31 개는 됨");
check(isThrown(() => createShader(32, 0, 0)), "키워드 32 개는 던짐");
check(isThrown(() => createShader(0, 23, 0)), "장면 키워드 23 개는 던짐");
check(isThrown(() => createShader(1, 0, 2 ** 31)), "비트 31 을 남기면 던짐");

// 4. 변형 열쇠: 두 낱말을 엮고 되푼다. (가장 큰 값은 2^53 - 1)
const largestKey = Shader.readVariantKey(2 ** 31 - 1, 2 ** 22 - 1);
checkEqual(largestKey, Number.MAX_SAFE_INTEGER, "가장 큰 변형 열쇠");
const sampleList = [[0, 0], [1, 0], [0, 1], [16383, 4095], [MORPH_BIT | LOD_FADE_BIT | 16383, 4095], [wideShader.getFullMaterialKeywordMask(), 2 ** 22 - 1], [2 ** 31 - 1, 2 ** 22 - 1], [536870912, 2097152]];
for (const [materialKeywordMask, sceneKeywordMask] of sampleList) {
	const masks = Shader.readVariantKeywordMasks(Shader.readVariantKey(materialKeywordMask, sceneKeywordMask));
	checkEqual(masks.materialKeywordMask, materialKeywordMask, "되푼 재질 낱말 " + materialKeywordMask);
	checkEqual(masks.sceneKeywordMask, sceneKeywordMask, "되푼 장면 낱말 " + sceneKeywordMask);
}
const keySet = new Set();
for (let materialBit = 0; materialBit < 31; ++materialBit) {
	for (let sceneBit = 0; sceneBit < 22; ++sceneBit) {
		keySet.add(Shader.readVariantKey(2 ** materialBit, 2 ** sceneBit));
	}
}
checkEqual(keySet.size, 31 * 22, "비트 하나씩의 열쇠가 모두 다름");
checkEqual(Shader.readVariantKeywordMasks(-1).materialKeywordMask, 0, "음수 열쇠는 두 낱말 0");

// 5. 품질 덜기 값은 변형 열쇠와 같은 꼴이다.
checkEqual(ToonRenderer.readFeatureQualityMask(["matcap", "rim"]), Shader.readVariantKey(8, 4), "품질 덜기 값 = 그리기 낱말 x 4194304 + 빛 낱말");
checkEqual(ToonRenderer.readFeatureQualityMask(["matcap", "rim"]), 8 * 4194304 + 4, "품질 덜기 값의 수");

finish("셰이더 키워드 낱말");

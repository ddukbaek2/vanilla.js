//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { CullMode } from "./materialbase.js";


//==============================================================================
// 모형 파일 재질의 면과 알파 풀이. (안쪽용, 스킨 모형의 LitMaterial 과 정적 GLB 읽기가 같은 뜻으로 읽게 나눠 쓴다)
// - https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#alpha-coverage , #double-sided , #reference-material
// - 러스트 판 src/graphics3d/surfacedescription.rs 와 같은 셈이다.
//==============================================================================


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// glTF 재질의 면과 알파 칸 읽기. (없는 칸은 명세의 처음 값: 한 면, OPAQUE, 문턱 0.5, 바탕색의 알파 1)
//==============================================================================
/**
 * @param { object } material - glTF 재질. (재질을 주지 않은 프리미티브는 빈 객체)
 * @returns { { isDoubleSided: boolean, alphaMode: string, alphaCutoff: number, opacity: number } } 면과 알파 서술. (LitMaterial.createDefaultDescription 의 같은 이름 칸)
 * @private
 */
export function readGltfSurfaceDescription(material) {
	const pbrMetallicRoughness = material.pbrMetallicRoughness;
	const baseColorFactor = pbrMetallicRoughness !== undefined && pbrMetallicRoughness !== null ? pbrMetallicRoughness.baseColorFactor : undefined;
	return {
		isDoubleSided: material.doubleSided === true,
		alphaMode: typeof material.alphaMode === "string" ? material.alphaMode : "OPAQUE",
		alphaCutoff: typeof material.alphaCutoff === "number" ? material.alphaCutoff : 0.5,
		opacity: System.Array.isArray(baseColorFactor) && baseColorFactor.length > 3 ? baseColorFactor[3] : 1,
	};
}

//==============================================================================
// 면과 알파 서술을 그리기 값으로 풀기. (없는 칸은 LitMaterial.createDefaultDescription 의 처음 값)
// - OPAQUE 는 알파를 읽지 않는다. MASK 는 알파(바탕색의 알파 x 텍스처의 알파 x 꼭짓점 색의 알파)가 문턱 이상이면 불투명, 아니면 버린다. 문턱 0 은 모두 남으니 OPAQUE 와 같고 1 을 넘으면 모두 버린다. BLEND 는 비치는 것이다.
// - alphaMode 가 null 이거나 모르는 글이면 엔진의 규칙이다. (불투명도가 1 보다 작으면 비치는 것)
//==============================================================================
/**
 * @param { object } description - 면과 알파 서술. ({ isDoubleSided, alphaMode, alphaCutoff, opacity })
 * @returns { { cullMode: string, isAlphaIgnored: boolean, alphaCutoff: number, maskOpacity: number, opacity: number, isBlended: boolean } } 풀이. (alphaCutoff 는 0 이면 끔, maskOpacity 는 문턱과 견줄 때만 곱하는 불투명도, opacity 는 비치는 불투명도, isBlended 는 불투명도가 1 이어도 비치는 것인지)
 * @private
 */
export function resolveSurfaceDescription(description) {
	const opacity = description.opacity !== undefined ? description.opacity : 1;
	const alphaCutoff = description.alphaCutoff !== undefined ? description.alphaCutoff : 0.5;
	const surface = { cullMode: description.isDoubleSided === false ? CullMode.back : CullMode.off, isAlphaIgnored: false, alphaCutoff: 0, maskOpacity: 1, opacity: 1, isBlended: false };
	switch (description.alphaMode) {
		case "OPAQUE": {
			surface.isAlphaIgnored = true;
			break;
		}
		case "MASK": {
			if (alphaCutoff <= 0) {
				surface.isAlphaIgnored = true;
			}
			else {
				surface.alphaCutoff = alphaCutoff;
				surface.maskOpacity = alphaCutoff > 1 ? 0 : opacity;
			}
			break;
		}
		case "BLEND": {
			surface.opacity = opacity;
			surface.isBlended = true;
			break;
		}
		default: {
			surface.opacity = opacity;
			break;
		}
	}
	return surface;
}

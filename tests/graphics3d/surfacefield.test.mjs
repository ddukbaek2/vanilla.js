//==============================================================================
// 표면 구조체의 정밀한 칸을 전역 변수로 올리는 글 바꾸기 시험. (node tests/graphics3d/surfacefield.test.mjs, 러스트 판 src/graphics3d/surfacefield.rs 의 시험과 같은 경우)
// - 조각의 읽기, 고치기, 묶음 칸, 도우미 함수는 전역 변수로 바뀐다. 표면이 두 벌이 될 수 있는 조각은 바꾸지 않는다(null).
// - 다 이은 셰이더는 구조체에서 그 칸을 빼고 바로 뒤에 전역 변수를 선언한다.
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import { liftSurfaceFields, rewriteSurfaceChunks } from "../../src/graphics3d/surfacefield.js";

//==============================================================================
// 표면 조각 하나를 바꾼 글. (null 이면 구조체 그대로)
//==============================================================================
function rewriteSurface(surfaceChunk, lightChunk = "", uniformChunk = "") {
	const chunks = rewriteSurfaceChunks([uniformChunk, surfaceChunk, lightChunk], "ToonSurface", "ToonLighting");
	return chunks === null ? null : chunks.join("|");
}

// 1. 바꾸는 것.
const HEAD = "void applySurface(inout ToonSurface surface) { ";
const LIGHT_HEAD = "void applyLight(ToonSurface surface, inout ToonLighting lighting) { ";
for (const [name, body, expected] of [
	["읽기", "surface.baseColor *= texture(map, surface.uv).rgb;", "surface.baseColor *= texture(map, exactUv).rgb;"],
	["둘째 UV", "surface.baseColor.rg = surface.uv1 + surface.uv;", "surface.baseColor.rg = exactUv1 + exactUv;"],
	["자리와 묶음 칸", "float y = surface.worldPosition.y + surface.localPosition.xz[1];", "float y = exactWorldPosition.y + exactLocalPosition.xz[1];"],
	["고치기", "surface.normal = normalize(surface.normal + surface.viewDirection); surface.worldPosition.y += 1.0;", "exactNormal = normalize(exactNormal + exactViewDirection); exactWorldPosition.y += 1.0;"],
	["빈칸과 주석", "vec2 uv = surface . uv; // surface.uv\n", "vec2 uv = exactUv; // surface.uv\n"],
	["남는 칸", "surface.emission += surface.baseColor * surface.alpha * 1.5e-1;", "surface.emission += surface.baseColor * surface.alpha * 1.5e-1;"],
]) {
	checkEqual(rewriteSurface(HEAD + body + " }"), "|" + HEAD + expected + " }|", name);
}
checkEqual(rewriteSurface("void applySurface(inout ToonSurface s) { s.baseColor.rg = s.uv; }"), "|void applySurface(inout ToonSurface s) { s.baseColor.rg = exactUv; }|", "다른 이름의 인자");
checkEqual(rewriteSurface("float readStripe(ToonSurface s) { return fract(s.localPosition.y); }\nvoid bend(inout ToonSurface t) { t.normal.x += 0.1; }\n" + HEAD + "bend(surface); }"),
	"|float readStripe(ToonSurface s) { return fract(exactLocalPosition.y); }\nvoid bend(inout ToonSurface t) { exactNormal.x += 0.1; }\n" + HEAD + "bend(surface); }|", "도우미 함수");
checkEqual(rewriteSurface(HEAD + "surface.baseColor *= 0.5; }", LIGHT_HEAD + "lighting.rim *= max(dot(surface.normal, surface.viewDirection), 0.0); }", "uniform float power;\n"),
	"uniform float power;\n|" + HEAD + "surface.baseColor *= 0.5; }|" + LIGHT_HEAD + "lighting.rim *= max(dot(exactNormal, exactViewDirection), 0.0); }", "빛 조각의 읽기");
checkEqual(rewriteSurface("void shift(inout vec2 point) { point += 0.1; }\n" + HEAD + "shift(surface.uv); }"), "|void shift(inout vec2 point) { point += 0.1; }\n" + HEAD + "shift(exactUv); }|", "고칠 수 있는 표면의 칸을 고치는 함수에 넘기기");

// 2. 바꾸지 않는 것.
for (const [name, surfaceChunk, lightChunk, uniformChunk] of [
	["베낀 표면", HEAD + "ToonSurface other = surface; other.normal = vec3(0.0); }"],
	["비운 표면", HEAD + "ToonSurface other; surface.alpha = 0.5; }"],
	["통째로 넣기", "ToonSurface kept;\n" + HEAD + "kept = surface; }"],
	["돌려주는 함수", "ToonSurface bend(ToonSurface s) { return s; }\n" + HEAD + "surface = bend(surface); }"],
	["값으로 받은 표면 고치기", HEAD + "surface.alpha = 1.0; }", LIGHT_HEAD + "surface.normal.y = 1.0; lighting.rim *= surface.normal.y; }"],
	["값으로 받은 표면 늘리기", HEAD + "surface.alpha = 1.0; }", LIGHT_HEAD + "lighting.rim *= ++surface.uv.x; }"],
	["값으로 받은 칸을 고치는 함수에 넘기기", "void shift(inout vec2 point) { point += 0.1; }\n" + HEAD + "surface.alpha = 1.0; }", LIGHT_HEAD + "shift(surface.uv); lighting.rim *= surface.uv.x; }"],
	["값으로 받은 표면을 고치는 함수에 넘기기", "void bend(inout ToonSurface t) { t.normal.x += 0.1; }\n" + HEAD + "surface.alpha = 1.0; }", LIGHT_HEAD + "bend(surface); }"],
	["매크로의 인자", "#define STRIPE(s) fract(s.uv.x)\n" + HEAD + "surface.alpha = STRIPE(surface); }"],
	["조각의 구조체", "struct Layer { vec2 uv; };\n" + HEAD + "Layer layer; layer.uv = surface.uv; }"],
	["같은 이름의 변수", HEAD + "vec2 exactUv = surface.uv * 2.0; surface.alpha = exactUv.x; }"],
	["유니폼 조각의 전역 표면", HEAD + "surface.alpha = 1.0; }", "", "ToonSurface kept;\n"],
]) {
	checkEqual(rewriteSurface(surfaceChunk, lightChunk, uniformChunk), null, name + "는 구조체 그대로");
}

// 3. 다 이은 셰이더.
const source = "struct ToonSurface {\n	vec3 baseColor;\n	vec3 normal;\n	vec2 uv;\n	vec2 uv1;\n	vec3 worldPosition;\n	float alpha;\n};\nvoid main() {\n	surface.uv1 = surfaceUv1;\n	surface.uv = surfaceUv;\n	skinSurface.normal = surface.normal;\n	surface.worldPosition = worldPosition;\n}\n";
const lifted = liftSurfaceFields(source, "ToonSurface");
checkEqual(lifted, "struct ToonSurface {\n	vec3 baseColor;\n	float alpha;\n};\nvec3 exactNormal;\nvec3 exactWorldPosition;\nvec2 exactUv1;\nvec2 exactUv;\nvoid main() {\n	exactUv1 = surfaceUv1;\n	exactUv = surfaceUv;\n	skinSurface.normal = exactNormal;\n	exactWorldPosition = worldPosition;\n}\n", "구조체에서 빼고 전역으로 선언");
checkEqual(liftSurfaceFields(source, "Surface"), source, "그 구조체가 없으면 그대로");
check(!lifted.includes("	vec3 normal;"), "구조체에 노멀이 남지 않음");
finish("surfacefield");

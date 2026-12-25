//==============================================================================
// 조각 셰이더의 표면 구조체에서 정밀한 칸을 전역 변수로 올리기. (안쪽용, 프로그램을 짓는 마지막에 엔진의 글과 재질 조각을 함께 바꾼다)
// - 일부 안드로이드 GPU(아드레노, 갤럭시 Z 폴드3 의 Adreno 660 크롬에서 확인)는 조각 셰이더의 구조체를 highp 여도 16 비트 실수로 담는다. 벡터, 행렬, 배열과 정점 셰이더는 32 비트 그대로다.
//   자리는 원점에서 230 떨어지면 0.125 씩, UV 는 2048 텍셀 가운데 하나씩 뭉개져 점광 그림자가 찢어지고 텍스처가 번진다. 노멀과 보는 쪽은 매끈한 재질의 하이라이트에 알갱이를 낸다.
// - 그래서 Surface 와 ToonSurface 의 노멀, 모형 노멀, 모형 자리, 월드 자리, 보는 쪽, UV 둘은 구조체에서 빼고 exactNormal 같은 전역 변수로 둔다. 색과 몫처럼 16 비트로 넉넉한 칸은 구조체에 남는다.
// - 엔진의 글과 재질 조각은 지금처럼 surface.normal 로 쓴다. 여기서 같은 전역을 가리키게 바꾸니, 조각이 바꾼 값은 뒤의 엔진 셈이 그대로 따른다. 셈은 같아 다른 GPU 의 화면은 그대로다.
// - 표면은 프로그램에 하나뿐이라 전역 하나로 된다. 조각이 표면을 베껴 두 벌을 만들 수 있으면(지역 변수로 선언, 통째로 넣기, 값으로 받은 것을 고침) 뜻이 달라지니 그 재질은 바꾸지 않고 구조체 그대로 둔다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 올리는 칸. (구조체의 칸 이름 → 꼴과 전역 변수 이름, uv1 은 uv 보다 먼저 바꾼다)
const EXACT_FIELD_LIST = System.Object.freeze([
	["normal", "vec3", "exactNormal"],
	["geometryNormal", "vec3", "exactGeometryNormal"],
	["localPosition", "vec3", "exactLocalPosition"],
	["worldPosition", "vec3", "exactWorldPosition"],
	["viewDirection", "vec3", "exactViewDirection"],
	["uv1", "vec2", "exactUv1"],
	["uv", "vec2", "exactUv"],
]);
const EXACT_NAME_TABLE = new System.Map(EXACT_FIELD_LIST.map(([field, , exactName]) => [field, exactName]));
const EXACT_NAME_SET = new System.Set(EXACT_NAME_TABLE.values());

// 표면 조각이 정의하는 함수. (엔진이 표면을 inout 으로 넘긴다)
const SURFACE_FUNCTION_NAME = "applySurface";

// 두 글자 기호. (한 글자 = 와 헷갈리지 않게 먼저 본다)
const DOUBLE_SYMBOL_SET = new System.Set(["+=", "-=", "*=", "/=", "++", "--", "==", "<=", ">=", "!=", "&&", "||"]);
const WRITE_SYMBOL_SET = new System.Set(["=", "+=", "-=", "*=", "/=", "++", "--"]);


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 이름의 글자인지. (영문자, 숫자, 밑줄)
//==============================================================================
/**
 * @param { string } character - 글자 하나.
 * @returns { boolean } 이름의 글자면 true.
 */
function isNameCharacter(character) {
	return (character >= "a" && character <= "z") || (character >= "A" && character <= "Z") || (character >= "0" && character <= "9") || character === "_";
}

//==============================================================================
// 셰이더 글을 낱말로 나누기. (빈칸과 주석은 뺀다, 숫자는 점까지 한 낱말)
//==============================================================================
/**
 * @param { string } source - GLSL.
 * @returns { Array<object> } 차례대로 { text, start } 목록.
 */
function readShaderTokens(source) {
	const tokens = [];
	let index = 0;
	while (index < source.length) {
		const character = source[index];
		const pair = source.slice(index, index + 2);
		if (pair === "//" || pair === "/*") {
			const end = source.indexOf(pair === "//" ? "\n" : "*/", index + 2);
			index = end < 0 ? source.length : end + (pair === "//" ? 1 : 2);
			continue;
		}
		const start = index;
		if (isNameCharacter(character) || (character === "." && source[index + 1] >= "0" && source[index + 1] <= "9")) {
			const isNumber = character === "." || (character >= "0" && character <= "9");
			++index;
			while (index < source.length && (isNameCharacter(source[index]) || (isNumber && source[index] === "."))) {
				++index;
			}
		}
		else if (character === " " || character === "\t" || character === "\n" || character === "\r") {
			++index;
			continue;
		}
		else {
			index += DOUBLE_SYMBOL_SET.has(pair) ? 2 : 1;
		}
		tokens.push({ text: source.slice(start, index), start: start });
	}
	return tokens;
}

//==============================================================================
// 조각 하나의 표면 칸을 전역 변수로 바꾸기.
//==============================================================================
/**
 * @param { string } chunk - 재질 조각.
 * @param { string } surfaceType - 표면 구조체의 이름. (Surface, ToonSurface)
 * @param { string } lightingType - 빛 구조체의 이름. (Lighting, ToonLighting, 값을 돌려주는 인자여도 표면 칸과 섞이지 않는다)
 * @param { object } usage - 조각들이 함께 채우는 쓰임. ({ hasOutputHelper, isFieldPassed, hasSurfaceHelper, isSurfacePassed })
 * @returns { string | null } 바꾼 조각. (표면이 하나뿐이라고 확신할 수 없으면 null)
 */
function rewriteSurfaceChunk(chunk, surfaceType, lightingType, usage) {
	const tokens = readShaderTokens(chunk);
	const readText = (index) => index >= 0 && index < tokens.length ? tokens[index].text : "";
	const isArgument = (previous, next) => (previous === "(" || previous === ",") && (next === "," || next === ")");
	const writableTable = new System.Map(); // 표면을 받은 인자 이름 → 지금 함수가 고칠 수 있는지. (inout)
	let functionName = "";
	let result = "";
	let copiedEnd = 0;
	for (let index = 0; index < tokens.length; ++index) {
		const text = readText(index);
		const previous = readText(index - 1);
		const next = readText(index + 1);
		if (next === "(") {
			functionName = text;
		}
		if (text === surfaceType) {
			const isWritable = previous === "inout";
			const following = readText(index + 2);
			if (!isNameCharacter(next.slice(0, 1)) || (following !== "," && following !== ")") || previous === "out") {
				return null; // 인자가 아닌 선언이나 생성자.
			}
			writableTable.set(next, isWritable);
			usage.hasSurfaceHelper = usage.hasSurfaceHelper || (isWritable && functionName !== SURFACE_FUNCTION_NAME);
			++index;
			continue;
		}
		if (EXACT_NAME_SET.has(text)) {
			return null;
		}
		if ((text === "inout" || text === "out") && next !== surfaceType && next !== lightingType) {
			usage.hasOutputHelper = true;
		}
		if (previous === ".") {
			if (EXACT_NAME_TABLE.has(text)) {
				return null; // 표면이 아닌 것의 같은 이름 칸. (조각의 구조체, 매크로의 인자)
			}
			continue;
		}
		if (!writableTable.has(text)) {
			continue;
		}
		const isWritable = writableTable.get(text);
		if (next !== ".") {
			if (!isArgument(previous, next)) {
				return null; // 통째로 넣거나 돌려준다.
			}
			usage.isSurfacePassed = usage.isSurfacePassed || !isWritable;
			continue;
		}
		const field = readText(index + 2);
		if (EXACT_NAME_TABLE.has(field)) {
			let last = index + 3;
			while (readText(last) === "." || readText(last) === "[") {
				if (readText(last) === ".") {
					last += 2;
					continue;
				}
				while (last < tokens.length && readText(last) !== "]") {
					++last;
				}
				++last;
			}
			if (!isWritable) {
				if (WRITE_SYMBOL_SET.has(readText(last)) || previous === "++" || previous === "--") {
					return null; // 값으로 받은 표면을 고친다. (부른 쪽은 그대로여야 한다)
				}
				usage.isFieldPassed = usage.isFieldPassed || isArgument(previous, readText(last));
			}
			result += chunk.slice(copiedEnd, tokens[index].start) + EXACT_NAME_TABLE.get(field);
			copiedEnd = tokens[index + 2].start + field.length;
		}
		index += 2;
	}
	return result + chunk.slice(copiedEnd);
}

//==============================================================================
// 재질 조각들의 표면 칸을 전역 변수로 바꾸기. (셋을 함께 본다, 한 조각이 정의한 함수를 다른 조각이 부른다)
//==============================================================================
/**
 * @param { Array<string> } chunks - 재질 조각. (uniformChunk, surfaceChunk, lightChunk 차례)
 * @param { string } surfaceType - 표면 구조체의 이름. (Surface, ToonSurface)
 * @param { string } lightingType - 빛 구조체의 이름. (Lighting, ToonLighting)
 * @returns { Array<string> | null } 바꾼 조각. (구조체 그대로 두어야 하면 null)
 */
export function rewriteSurfaceChunks(chunks, surfaceType, lightingType) {
	const usage = { hasOutputHelper: false, isFieldPassed: false, hasSurfaceHelper: false, isSurfacePassed: false };
	const rewrittenChunks = [];
	for (const chunk of chunks) {
		const rewrittenChunk = rewriteSurfaceChunk(chunk, surfaceType, lightingType, usage);
		if (rewrittenChunk === null) {
			return null;
		}
		rewrittenChunks.push(rewrittenChunk);
	}
	// 값으로 받은 표면이나 그 칸을 고치는 함수에 넘길 수 있으면 부른 쪽의 값까지 바뀐다.
	if ((usage.hasOutputHelper && usage.isFieldPassed) || (usage.hasSurfaceHelper && usage.isSurfacePassed)) {
		return null;
	}
	return rewrittenChunks;
}

//==============================================================================
// 조각 셰이더의 표면 칸을 전역 변수로 올리기. (엔진의 글은 표면을 늘 surface 로 받는다, 재질 조각은 rewriteSurfaceChunks 로 먼저 바꾼 것)
//==============================================================================
/**
 * @param { string } fragmentShader - 다 이은 조각 셰이더.
 * @param { string } surfaceType - 표면 구조체의 이름. (Surface, ToonSurface)
 * @returns { string } 올린 글. (그 구조체가 없으면 그대로)
 */
export function liftSurfaceFields(fragmentShader, surfaceType) {
	const structStart = fragmentShader.indexOf(`struct ${surfaceType} {\n`);
	if (structStart < 0) {
		return fragmentShader;
	}
	const structEnd = fragmentShader.indexOf("};\n", structStart) + 3;
	let structSource = fragmentShader.slice(structStart, structEnd);
	let declarations = "";
	for (const [field, type, exactName] of EXACT_FIELD_LIST) {
		const fieldLine = `	${type} ${field};\n`;
		if (structSource.includes(fieldLine)) {
			structSource = structSource.replace(fieldLine, "");
			declarations += `${type} ${exactName};\n`;
		}
	}
	let liftedShader = fragmentShader.slice(0, structStart) + structSource + declarations + fragmentShader.slice(structEnd);
	for (const [field, , exactName] of EXACT_FIELD_LIST) {
		liftedShader = liftedShader.replaceAll(`surface.${field}`, exactName);
	}
	return liftedShader;
}

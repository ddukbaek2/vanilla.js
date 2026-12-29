//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { RenderTarget } from "./rendertarget.js";
import { BloomEffect } from "./bloomeffect.js";
import { MultiLevelBloomEffect } from "./multilevelbloomeffect.js";
import { FullscreenPass } from "../core/fullscreenpass.js";
import { Matrix4 } from "../base/matrix4.js";
import { Vector3 } from "../base/vector3.js";
import { SCREEN_OUTLINE_MAXIMUM_LINE_ID, ScreenOutline } from "./screenoutline.js";
import { readColorSpace, readEngineColorSpace, addColorSpaceDefine } from "../core/graphic/colorspace.js";
import { FrameProfiler } from "../core/graphic/frameprofiler.js";
import { WebGLStateCache } from "../core/graphic/webglstatecache.js";
import { AmbientOcclusionMethod, QualityItem, readEngineQualitySettings } from "../core/qualitysettings.js";
import { ShaderProgramPrewarm, SHADER_PREWARM_FINISH_PER_STEP } from "./shaderprogramcache.js";
import { readAmbientOcclusionColorValue } from "./toon/toonrenderer.js";
import { ScreenReflectionEffect, createStrengthReflector, readScreenReflectionSettings } from "./screenreflection.js";
import { SubsurfaceScatteringPass, readSubsurfaceScatteringSettings } from "./subsurfacescatteringpass.js";


/**
 * @example <caption>툰 장면을 실수 판에 그리고 블룸과 톤매핑으로 내기</caption>
 * import { ToonRenderer, PostProcessStack, MeshBuilder, createSphereGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height, { sampleCount: 4 });
 * postProcess.setExposure(1.2);
 * postProcess.setBloom(true, 0.8, 0.9, 1.6);
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * renderer.setHdrOutput(postProcess.getUseFloatColor());
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createIdentity(), "#ffd080", { glow: 2 });
 * const mesh = renderer.createMesh(builder.readArrays());
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.setAspectRatio(canvas.width / canvas.height);
 * camera.lookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
 * postProcess.begin([0.02, 0.02, 0.04]);
 * renderer.beginFrameWithCamera(camera);
 * renderer.drawMesh(mesh, Matrix4.createIdentity());
 * renderer.endFrame();
 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 판을 덮어쓰기 앞에 비울 값. (옛 내용을 읽어 들이지 않게 하는 비우기. invalidateFramebuffer 는 아이패드와 아이폰 사파리에서 프레임마다 수 ~ 수십 ms 가 붙어 쓰지 않는다)
const ZERO_CLEAR_FLOAT_VALUE = new System.Float32Array(4);
// 합성 셰이더. (톤매핑 곡선과 색 표는 정의로 고른다, 정의가 없으면 ACES 곡선에 색 표 없음)
// - TOON_TONE_MAPPING_NEUTRAL, TOON_TONE_MAPPING_HABLE, TOON_TONE_MAPPING_REINHARD, TOON_TONE_MAPPING_LINEAR 가운데 하나를 정의하면 그 곡선을 쓴다. (setToneMapping)
// - TOON_COLOR_LOOKUP 을 정의하면 색 보정(대비) 뒤, 가장자리 어둡게 앞에서 색 표(3D 텍스처)를 읽어 세기만큼 섞는다. (setColorLookup)
const COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sceneTexture;
uniform sampler2D bloomTexture;
uniform sampler2D depthTexture;
uniform float bloomStrength;
uniform float exposure;
uniform float hdrInput;
uniform float brightness;
uniform vec4 litCenter;
uniform float litInnerRadius;
uniform mat4 inverseViewProjectionMatrix;
uniform float saturation;
uniform float contrast;
uniform vec3 toneColor;
uniform float toneAmount;
uniform vec3 hazeColor;
uniform float hazeAmount;
uniform float vignetteStrength;
#if defined(TOON_TONE_MAPPING_HABLE) || defined(TOON_TONE_MAPPING_REINHARD)
uniform float whitePoint;
#endif
#ifdef TOON_COLOR_LOOKUP
precision highp sampler3D;
uniform sampler3D colorLookupTexture;
uniform float colorLookupStrength;
uniform vec3 colorLookupScale;
uniform vec3 colorLookupOffset;
#endif
out vec4 fragmentColor;
#ifdef TOON_TONE_MAPPING_HABLE
vec3 mapHableCurve(vec3 color) {
	return (color * (0.15 * color + 0.10 * 0.50) + 0.20 * 0.02) / (color * (0.15 * color + 0.50) + 0.20 * 0.30) - 0.02 / 0.30;
}
#endif
vec3 mapTone(vec3 color) {
	color *= exposure;
#if defined(TOON_TONE_MAPPING_NEUTRAL)
	float minimumChannel = min(color.r, min(color.g, color.b));
	float offset = minimumChannel <= 0.08 ? minimumChannel - 6.25 * minimumChannel * minimumChannel : 0.04;
	color -= offset;
	float peak = max(color.r, max(color.g, color.b));
	if (peak <= 0.76) {
		return clamp(color, 0.0, 1.0);
	}
	float newPeak = 1.0 - 0.24 * 0.24 / (peak + 0.24 - 0.76);
	color *= newPeak / peak;
	float keep = 1.0 / (0.15 * (peak - newPeak) + 1.0);
	return clamp(mix(vec3(newPeak), color, keep), 0.0, 1.0);
#elif defined(TOON_TONE_MAPPING_HABLE)
	return clamp(mapHableCurve(color * 2.0) / mapHableCurve(vec3(whitePoint)), 0.0, 1.0);
#elif defined(TOON_TONE_MAPPING_REINHARD)
	return clamp(color * (1.0 + color / (whitePoint * whitePoint)) / (1.0 + color), 0.0, 1.0);
#elif defined(TOON_TONE_MAPPING_LINEAR)
	return clamp(color, 0.0, 1.0);
#else
	return clamp((color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14), 0.0, 1.0);
#endif
}
#ifdef TOON_COLOR_LOOKUP
vec3 applyColorLookup(vec3 color) {
	vec3 clampedColor = clamp(color, 0.0, 1.0);
	float lookupSize = float(textureSize(colorLookupTexture, 0).x);
	vec3 domainColor = clamp(clampedColor * colorLookupScale + colorLookupOffset, 0.0, 1.0);
	vec3 lookupCoordinate = domainColor * ((lookupSize - 1.0) / lookupSize) + 0.5 / lookupSize;
	vec3 lookupColor = texture(colorLookupTexture, lookupCoordinate).rgb;
	return mix(clampedColor, lookupColor, colorLookupStrength);
}
#endif
#ifdef VANILLA_COLOR_SPACE_LINEAR
vec3 toOutput(vec3 color) {
	return mix(color * 12.92, 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), color));
}
#endif
void main() {
	vec3 scene = texture(sceneTexture, fragmentTextureCoordinate).rgb;
	vec3 bloom = texture(bloomTexture, fragmentTextureCoordinate).rgb;
#ifdef VANILLA_COLOR_SPACE_LINEAR
	vec3 color = hdrInput > 0.5 ? toOutput(mapTone(scene + bloom * bloomStrength)) : clamp(scene + bloom * bloomStrength, 0.0, 1.0);
#else
	vec3 color = hdrInput > 0.5 ? pow(mapTone(scene + bloom * bloomStrength), vec3(1.0 / 2.2)) : clamp(scene + bloom * bloomStrength, 0.0, 1.0);
#endif
	float localBrightness = brightness;
	if (litCenter.w > 0.0) {
		float depth = texture(depthTexture, fragmentTextureCoordinate).r;
		vec4 worldPoint = inverseViewProjectionMatrix * vec4(fragmentTextureCoordinate * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
		float litDistance = length(worldPoint.xz / worldPoint.w - litCenter.xz);
		localBrightness = mix(brightness, 1.0, 1.0 - smoothstep(litInnerRadius, litCenter.w, litDistance));
	}
	color *= localBrightness;
	float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
	color = mix(vec3(luminance), color, saturation);
	color = mix(color, color * toneColor, toneAmount);
	color = mix(color, hazeColor, hazeAmount * (1.0 - luminance));
	color = (color - 0.5) * contrast + 0.5;
#ifdef TOON_COLOR_LOOKUP
	color = applyColorLookup(color);
#endif
	vec2 centered = fragmentTextureCoordinate * 2.0 - 1.0;
	color *= 1.0 - vignetteStrength * smoothstep(0.45, 1.42, length(centered));
	fragmentColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

// 합성 셰이더에서 알파를 나르는 꼴을 지을 때 바꾸는 자리. (main 의 앞 세 줄, 빛의 합, 마지막 줄)
const COMPOSITE_MAIN_HEAD = `void main() {
	vec3 scene = texture(sceneTexture, fragmentTextureCoordinate).rgb;
	vec3 bloom = texture(bloomTexture, fragmentTextureCoordinate).rgb;
`;
const COMPOSITE_LIGHT_SUM = "scene + bloom * bloomStrength";
const COMPOSITE_MAIN_TAIL = `	fragmentColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;
// 알파를 나르는 합성의 main. (씬 판은 미리 곱한 선형 색과 덮은 몫(알파)이다, 톤매핑부터 가장자리 어둡게까지가 shadeDisplay)
// - 덮은 몫이 1 인 화소는 불투명 합성과 같은 셈이라 같은 색이다.
// - 그 밖은 덮은 몫과 빈 몫을 따로 화면 색으로 바꿔 몫대로 더한다. 덮은 쪽 색은 알파로 나눠 곧은 색으로 돌린 뒤 셈하고 다시 곱하므로 가장자리에 검은 테도 흰 테도 없다.
// - 더해진 빛(블룸, 글레어, 알파보다 밝은 몫인 더하기 섞기의 빛)은 두 몫에 같이 더한다. 빈 곳에서는 빛이 화면 색을 밝힌 만큼만 남기고 알파는 올리지 않아, 얹을 때 바탕에 더해지는 빛이 된다.
//   (유니티 URP 의 UberPost 도 알파 0 인 곳에 블룸 색을 남기고 알파는 씬의 것을 그대로 낸다)
// - 빛이 없는 빈 곳은 색 보정(대비, 안개빛)을 켜도 0 이다.
const COMPOSITE_ALPHA_MAIN = `void main() {
	vec4 scene = texture(sceneTexture, fragmentTextureCoordinate);
	vec3 bloom = texture(bloomTexture, fragmentTextureCoordinate).rgb;
	float alpha = clamp(scene.a, 0.0, 1.0);
	vec3 color;
	if (alpha >= 1.0) {
		color = shadeDisplay(scene.rgb + bloom * bloomStrength);
	}
	else {
		vec3 addedLight = max(scene.rgb - alpha, vec3(0.0)) + bloom * bloomStrength;
		color = max(shadeDisplay(addedLight) - shadeDisplay(vec3(0.0)), vec3(0.0)) * (1.0 - alpha);
		if (alpha > 0.0) {
			color += shadeDisplay(min(scene.rgb / alpha, vec3(1.0)) + addedLight) * alpha;
		}
	}
	fragmentColor = vec4(color, alpha);
}
`;
// 알파를 나르는 합성 셰이더. (setAlphaOutput, 합성 셰이더의 main 을 shadeDisplay 함수로 바꾸고 위의 main 을 잇는다)
const COMPOSITE_ALPHA_FRAGMENT_SHADER = COMPOSITE_FRAGMENT_SHADER.replace(COMPOSITE_MAIN_HEAD, "vec3 shadeDisplay(vec3 light) {\n").replaceAll(COMPOSITE_LIGHT_SUM, "light").replace(COMPOSITE_MAIN_TAIL, "\treturn clamp(color, 0.0, 1.0);\n}\n" + COMPOSITE_ALPHA_MAIN);

// FXAA 와 대비 적응 샤픈 셰이더. (예제 toonshading 의 FXAA_FRAGMENTSHADER_SOURCE 를 그대로 옮김, 톤매핑과 색 곡선을 마친 화면 색에 건다)
// - FXAA 는 휘도 대비로 끝 방향을 찾아 그 방향으로 두 번 섞는다. (NVIDIA FXAA 의 가벼운 꼴, 방향 줄임 1/8, 최소 1/128, 최대 8 텍셀)
// - sharpenStrength 가 0 보다 크면 FXAA 뒤에 이웃 넷의 대비에 맞춰 날을 세운다. (AMD FidelityFX CAS 와 같은 뜻의 대비 적응 샤픈)
const FXAA_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sourceTexture;
uniform vec2 texelSize;
uniform float sharpenStrength;
out vec4 fragmentColor;

float luminance(vec3 color) {
	return dot(color, vec3(0.299, 0.587, 0.114));
}

vec3 sharpen(vec3 color, vec2 coordinate) {
	vec3 north = texture(sourceTexture, coordinate + vec2(0.0, -1.0) * texelSize).rgb;
	vec3 south = texture(sourceTexture, coordinate + vec2(0.0, 1.0) * texelSize).rgb;
	vec3 west = texture(sourceTexture, coordinate + vec2(-1.0, 0.0) * texelSize).rgb;
	vec3 east = texture(sourceTexture, coordinate + vec2(1.0, 0.0) * texelSize).rgb;
	vec3 minimumColor = min(color, min(min(north, south), min(west, east)));
	vec3 maximumColor = max(color, max(max(north, south), max(west, east)));
	vec3 contrast = min(minimumColor, 1.0 - maximumColor) / max(maximumColor, vec3(0.001));
	vec3 weight = sqrt(clamp(contrast, 0.0, 1.0)) * sharpenStrength;
	vec3 sharpened = (color + (north + south + west + east) * weight) / (1.0 + 4.0 * weight);
	return mix(color, color * 2.0 - sharpened, weight);
}

void main() {
	vec3 colorNorthWest = texture(sourceTexture, fragmentTextureCoordinate + vec2(-1.0, -1.0) * texelSize).rgb;
	vec3 colorNorthEast = texture(sourceTexture, fragmentTextureCoordinate + vec2(1.0, -1.0) * texelSize).rgb;
	vec3 colorSouthWest = texture(sourceTexture, fragmentTextureCoordinate + vec2(-1.0, 1.0) * texelSize).rgb;
	vec3 colorSouthEast = texture(sourceTexture, fragmentTextureCoordinate + vec2(1.0, 1.0) * texelSize).rgb;
	vec3 colorCenter = texture(sourceTexture, fragmentTextureCoordinate).rgb;
	float lumaNorthWest = luminance(colorNorthWest);
	float lumaNorthEast = luminance(colorNorthEast);
	float lumaSouthWest = luminance(colorSouthWest);
	float lumaSouthEast = luminance(colorSouthEast);
	float lumaCenter = luminance(colorCenter);
	float lumaMinimum = min(lumaCenter, min(min(lumaNorthWest, lumaNorthEast), min(lumaSouthWest, lumaSouthEast)));
	float lumaMaximum = max(lumaCenter, max(max(lumaNorthWest, lumaNorthEast), max(lumaSouthWest, lumaSouthEast)));

	vec2 direction;
	direction.x = -((lumaNorthWest + lumaNorthEast) - (lumaSouthWest + lumaSouthEast));
	direction.y = ((lumaNorthWest + lumaSouthWest) - (lumaNorthEast + lumaSouthEast));
	float directionReduce = max((lumaNorthWest + lumaNorthEast + lumaSouthWest + lumaSouthEast) * (0.25 * 0.125), 1.0 / 128.0);
	float reciprocalDirectionMinimum = 1.0 / (min(abs(direction.x), abs(direction.y)) + directionReduce);
	direction = min(vec2(8.0), max(vec2(-8.0), direction * reciprocalDirectionMinimum)) * texelSize;

	vec3 colorA = 0.5 * (texture(sourceTexture, fragmentTextureCoordinate + direction * (1.0 / 3.0 - 0.5)).rgb + texture(sourceTexture, fragmentTextureCoordinate + direction * (2.0 / 3.0 - 0.5)).rgb);
	vec3 colorB = colorA * 0.5 + 0.25 * (texture(sourceTexture, fragmentTextureCoordinate + direction * -0.5).rgb + texture(sourceTexture, fragmentTextureCoordinate + direction * 0.5).rgb);
	float lumaB = luminance(colorB);
	vec3 color = (lumaB < lumaMinimum || lumaB > lumaMaximum) ? colorA : colorB;
	if (sharpenStrength > 0.0) {
		color = sharpen(color, fragmentTextureCoordinate);
	}
	fragmentColor = vec4(color, 1.0);
}
`;

// 알파를 나르는 FXAA 셰이더. (setAlphaOutput, 위의 FXAA 와 같은 셈을 미리 곱한 색과 알파 네 칸에 건다)
// - 색만 섞으면 가장자리의 색과 알파가 어긋나 테가 생기므로 알파도 같은 자리에서 같은 몫으로 섞는다. 둘레가 모두 불투명한 화소는 불투명 FXAA 와 같은 색이다.
// - 빈 몫의 밝기는 둘레의 덮은 색이 어두우면 흰 쪽(1), 밝으면 검은 쪽(0)으로 본다. (검은 바깥선도 흰 물체도 빈 바탕과의 계단을 찾게)
// - 샤픈은 자기와 이웃 넷이 모두 불투명한 화소에만 건다. (비치는 화소의 색만 날을 세우면 알파와 어긋난다)
const FXAA_ALPHA_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sourceTexture;
uniform vec2 texelSize;
uniform float sharpenStrength;
out vec4 fragmentColor;

float luminance(vec3 color) {
	return dot(color, vec3(0.299, 0.587, 0.114));
}

float luminanceOver(vec4 color, float emptyLuminance) {
	return luminance(color.rgb) + (1.0 - color.a) * emptyLuminance;
}

vec3 sharpen(vec4 color, vec2 coordinate) {
	vec4 north = texture(sourceTexture, coordinate + vec2(0.0, -1.0) * texelSize);
	vec4 south = texture(sourceTexture, coordinate + vec2(0.0, 1.0) * texelSize);
	vec4 west = texture(sourceTexture, coordinate + vec2(-1.0, 0.0) * texelSize);
	vec4 east = texture(sourceTexture, coordinate + vec2(1.0, 0.0) * texelSize);
	if (min(color.a, min(min(north.a, south.a), min(west.a, east.a))) < 1.0) {
		return color.rgb;
	}
	vec3 minimumColor = min(color.rgb, min(min(north.rgb, south.rgb), min(west.rgb, east.rgb)));
	vec3 maximumColor = max(color.rgb, max(max(north.rgb, south.rgb), max(west.rgb, east.rgb)));
	vec3 contrast = min(minimumColor, 1.0 - maximumColor) / max(maximumColor, vec3(0.001));
	vec3 weight = sqrt(clamp(contrast, 0.0, 1.0)) * sharpenStrength;
	vec3 sharpened = (color.rgb + (north.rgb + south.rgb + west.rgb + east.rgb) * weight) / (1.0 + 4.0 * weight);
	return mix(color.rgb, color.rgb * 2.0 - sharpened, weight);
}

void main() {
	vec4 colorNorthWest = texture(sourceTexture, fragmentTextureCoordinate + vec2(-1.0, -1.0) * texelSize);
	vec4 colorNorthEast = texture(sourceTexture, fragmentTextureCoordinate + vec2(1.0, -1.0) * texelSize);
	vec4 colorSouthWest = texture(sourceTexture, fragmentTextureCoordinate + vec2(-1.0, 1.0) * texelSize);
	vec4 colorSouthEast = texture(sourceTexture, fragmentTextureCoordinate + vec2(1.0, 1.0) * texelSize);
	vec4 colorCenter = texture(sourceTexture, fragmentTextureCoordinate);
	vec4 colorSum = colorNorthWest + colorNorthEast + colorSouthWest + colorSouthEast + colorCenter;
	float emptyLuminance = luminance(colorSum.rgb) < 0.5 * colorSum.a ? 1.0 : 0.0;
	float lumaNorthWest = luminanceOver(colorNorthWest, emptyLuminance);
	float lumaNorthEast = luminanceOver(colorNorthEast, emptyLuminance);
	float lumaSouthWest = luminanceOver(colorSouthWest, emptyLuminance);
	float lumaSouthEast = luminanceOver(colorSouthEast, emptyLuminance);
	float lumaCenter = luminanceOver(colorCenter, emptyLuminance);
	float lumaMinimum = min(lumaCenter, min(min(lumaNorthWest, lumaNorthEast), min(lumaSouthWest, lumaSouthEast)));
	float lumaMaximum = max(lumaCenter, max(max(lumaNorthWest, lumaNorthEast), max(lumaSouthWest, lumaSouthEast)));

	vec2 direction;
	direction.x = -((lumaNorthWest + lumaNorthEast) - (lumaSouthWest + lumaSouthEast));
	direction.y = ((lumaNorthWest + lumaSouthWest) - (lumaNorthEast + lumaSouthEast));
	float directionReduce = max((lumaNorthWest + lumaNorthEast + lumaSouthWest + lumaSouthEast) * (0.25 * 0.125), 1.0 / 128.0);
	float reciprocalDirectionMinimum = 1.0 / (min(abs(direction.x), abs(direction.y)) + directionReduce);
	direction = min(vec2(8.0), max(vec2(-8.0), direction * reciprocalDirectionMinimum)) * texelSize;

	vec4 colorA = 0.5 * (texture(sourceTexture, fragmentTextureCoordinate + direction * (1.0 / 3.0 - 0.5)) + texture(sourceTexture, fragmentTextureCoordinate + direction * (2.0 / 3.0 - 0.5)));
	vec4 colorB = colorA * 0.5 + 0.25 * (texture(sourceTexture, fragmentTextureCoordinate + direction * -0.5) + texture(sourceTexture, fragmentTextureCoordinate + direction * 0.5));
	float lumaB = luminanceOver(colorB, emptyLuminance);
	vec4 color = (lumaB < lumaMinimum || lumaB > lumaMaximum) ? colorA : colorB;
	if (sharpenStrength > 0.0) {
		color.rgb = sharpen(color, fragmentTextureCoordinate);
	}
	fragmentColor = color;
}
`;

// 후처리 뒤 그리기 자리의 마지막 옮기기 셰이더. (FXAA 를 끈 때, 끝 화면 판을 출력 뷰포트로 선형 거르기로 옮긴다, 알파는 합성처럼 1)
const AFTER_POST_PROCESS_COPY_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sourceTexture;
out vec4 fragmentColor;
void main() {
	fragmentColor = vec4(texture(sourceTexture, fragmentTextureCoordinate).rgb, 1.0);
}
`;

// 알파를 나르는 마지막 옮기기 셰이더. (setAlphaOutput, 끝 화면 판의 미리 곱한 색과 알파를 그대로)
const AFTER_POST_PROCESS_COPY_ALPHA_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sourceTexture;
out vec4 fragmentColor;
void main() {
	fragmentColor = texture(sourceTexture, fragmentTextureCoordinate);
}
`;

// 선의 판의 팔면체 노멀(월드)을 보기 공간으로 읽기. (모서리 어둠의 두 방식이 같이 쓴다)
const AMBIENT_OCCLUSION_NORMAL_GLSL = `vec3 readViewNormal(ivec2 pixel) {
	vec2 folded = texelFetch(lineTexture, pixel, 0).rg * 2.0 - 1.0;
	vec3 normal = vec3(folded.x, 1.0 - abs(folded.x) - abs(folded.y), folded.y);
	float fold = max(-normal.y, 0.0);
	normal.x += normal.x >= 0.0 ? -fold : fold;
	normal.z += normal.z >= 0.0 ? -fold : fold;
	return normalize(viewRotation * normal);
}
`;
// 화면 공간 모서리 어둠(GTAO) 셰이더의 공용 머리. (선의 판의 노멀과 깊이를 읽는다)
// - 깊이는 역투영 행렬로 보기 공간 자리로 되돌려 원근과 직교를 함께 받는다. 노멀은 선의 판의 팔면체 노멀(월드)을 보기 회전으로 돌린다.
// - 반 해상도 칸 j 가 읽는 온 해상도 화소는 floor(j x 배 + 0.5) 다. (흐림과 키우기가 같은 화소를 다시 찾는다)
const AMBIENT_OCCLUSION_COMMON_CHUNK = `#version 300 es
precision highp float;
uniform sampler2D lineTexture;
uniform sampler2D depthTexture;
uniform mat4 inverseProjectionMatrix;
uniform mat3 viewRotation;
uniform vec2 sourceSize;
uniform vec2 sourceScale;
out vec4 fragmentColor;
float readDepth(ivec2 pixel) {
	return texelFetch(depthTexture, pixel, 0).r;
}
vec3 readViewPosition(ivec2 pixel, float depth) {
	vec2 point = (vec2(pixel) + 0.5) / sourceSize;
	vec4 position = inverseProjectionMatrix * vec4(point * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
	return position.xyz / position.w;
}
${AMBIENT_OCCLUSION_NORMAL_GLSL}ivec2 readSourcePixel(ivec2 cell) {
	return ivec2(floor(vec2(cell) * sourceScale + 0.5));
}
`;
// 반 해상도 GTAO. (Jimenez, Wu, Pesce, Jarabo 2016 "Practical Realtime Strategies for Accurate Indirect Occlusion" 의 지평선 적분)
// - 칸마다 화면 방향 조각 SLICE_COUNT 개를 돌려 양쪽으로 STEP_COUNT 걸음씩 가장 높은 지평선을 찾고, 투영한 노멀로 코사인 가중 보임을 닫힌 식으로 적분한다.
// - 조각 각과 걸음 자리는 인터리브드 그래디언트 잡음(Jimenez 2014)으로 칸마다 흩는다. 프레임마다 바꾸지 않으니 멈춘 화면은 그대로다. (뒤의 흐림이 잡음을 지운다)
// - 반지름 밖 표본은 0.6 반지름부터 반지름까지 줄여 가장 낮은 지평선 쪽으로 보낸다. (먼 벽이 가리지 않게)
// - 보임을 0.96 으로 나눠 1 에서 자른다. (트인 바닥과 볼록한 면은 정확히 1 이라 화면이 그대로다)
const AMBIENT_OCCLUSION_FRAGMENT_SHADER = AMBIENT_OCCLUSION_COMMON_CHUNK + `
uniform vec4 projectionRow;
uniform float isPerspective;
uniform float radius;
uniform float pixelsPerUnit;
const int SLICE_COUNT = 4;
const int STEP_COUNT = 6;
const float PI = 3.14159265;
const float HALF_PI = 1.57079633;
// 트인 면의 보임이 이 값 이상이면 1 로 본다. (8 비트 팔면체 노멀과 깊이 정밀도, 조각 넷의 잡음으로 평평하거나 볼록한 면이 0.98 쯤으로 셈해지는 것을 지운다)
const float SELF_OCCLUSION_LIMIT = 0.96;
float readNoise(vec2 pixel) {
	return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}
float readArc(float horizon, float normalAngle) {
	return 0.25 * (-cos(2.0 * horizon - normalAngle) + cos(normalAngle) + 2.0 * horizon * sin(normalAngle));
}
void main() {
	ivec2 cell = ivec2(gl_FragCoord.xy);
	ivec2 pixel = readSourcePixel(cell);
	float depth = readDepth(pixel);
	if (depth >= 1.0) {
		fragmentColor = vec4(1.0);
		return;
	}
	vec3 position = readViewPosition(pixel, depth);
	vec3 normal = readViewNormal(pixel);
	vec3 viewVector = isPerspective > 0.5 ? normalize(-position) : vec3(0.0, 0.0, 1.0);
	float radiusPixels = min(radius * pixelsPerUnit / max(dot(projectionRow, vec4(position, 1.0)), 0.0001), sourceSize.y * 0.25);
	if (radiusPixels < 1.0) {
		fragmentColor = vec4(1.0);
		return;
	}
	float sliceNoise = readNoise(gl_FragCoord.xy);
	float stepNoise = readNoise(gl_FragCoord.yx + vec2(23.0, 61.0));
	float falloffScale = 1.0 / (radius * 0.4);
	ivec2 maximumPixel = ivec2(sourceSize) - 1;
	vec2 center = vec2(pixel);
	float visibility = 0.0;
	for (int sliceIndex = 0; sliceIndex < SLICE_COUNT; ++sliceIndex) {
		float angle = (float(sliceIndex) + sliceNoise) * (PI / float(SLICE_COUNT));
		vec2 direction = vec2(cos(angle), sin(angle));
		vec3 directionVector = vec3(direction, 0.0);
		vec3 orthoDirection = directionVector - dot(directionVector, viewVector) * viewVector;
		vec3 axis = normalize(cross(directionVector, viewVector));
		vec3 projectedNormal = normal - axis * dot(normal, axis);
		float projectedLength = length(projectedNormal);
		float cosineNormal = clamp(dot(projectedNormal, viewVector) / max(projectedLength, 0.0001), -1.0, 1.0);
		float normalAngle = (dot(orthoDirection, projectedNormal) >= 0.0 ? 1.0 : -1.0) * acos(cosineNormal);
		float lowCosine0 = cos(normalAngle + HALF_PI);
		float lowCosine1 = cos(normalAngle - HALF_PI);
		float horizonCosine0 = lowCosine0;
		float horizonCosine1 = lowCosine1;
		for (int stepIndex = 0; stepIndex < STEP_COUNT; ++stepIndex) {
			float fraction = (float(stepIndex) + stepNoise) / float(STEP_COUNT);
			vec2 offset = direction * max(fraction * fraction * radiusPixels, float(stepIndex) + 1.0);
			ivec2 samplePixel0 = ivec2(floor(center + offset + 0.5));
			ivec2 samplePixel1 = ivec2(floor(center - offset + 0.5));
			if (all(greaterThanEqual(samplePixel0, ivec2(0))) && all(lessThanEqual(samplePixel0, maximumPixel))) {
				vec3 delta = readViewPosition(samplePixel0, readDepth(samplePixel0)) - position;
				float deltaLength = length(delta);
				float weight = clamp((radius - deltaLength) * falloffScale, 0.0, 1.0);
				horizonCosine0 = max(horizonCosine0, mix(lowCosine0, dot(delta, viewVector) / max(deltaLength, 0.0001), weight));
			}
			if (all(greaterThanEqual(samplePixel1, ivec2(0))) && all(lessThanEqual(samplePixel1, maximumPixel))) {
				vec3 delta = readViewPosition(samplePixel1, readDepth(samplePixel1)) - position;
				float deltaLength = length(delta);
				float weight = clamp((radius - deltaLength) * falloffScale, 0.0, 1.0);
				horizonCosine1 = max(horizonCosine1, mix(lowCosine1, dot(delta, viewVector) / max(deltaLength, 0.0001), weight));
			}
		}
		float horizon0 = normalAngle + min(acos(clamp(horizonCosine0, -1.0, 1.0)) - normalAngle, HALF_PI);
		float horizon1 = normalAngle + max(-acos(clamp(horizonCosine1, -1.0, 1.0)) - normalAngle, -HALF_PI);
		visibility += projectedLength * (readArc(horizon0, normalAngle) + readArc(horizon1, normalAngle));
	}
	fragmentColor = vec4(clamp(visibility / (float(SLICE_COUNT) * SELF_OCCLUSION_LIMIT), 0.0, 1.0), 0.0, 0.0, 1.0);
}
`;
// 가장자리 지키는 흐림의 무게. (탭 자리가 가운데의 접평면에서 떨어진 거리와 두 노멀의 각으로, Kopf 2007 joint bilateral 꼴)
const AMBIENT_OCCLUSION_WEIGHT_CHUNK = `
uniform float planeTolerance;
uniform sampler2D occlusionTexture;
uniform vec2 occlusionSize;
float readTapWeight(vec3 position, vec3 normal, ivec2 cell, out float occlusion) {
	ivec2 clampedCell = clamp(cell, ivec2(0), ivec2(occlusionSize) - 1);
	occlusion = texelFetch(occlusionTexture, clampedCell, 0).r;
	ivec2 pixel = readSourcePixel(clampedCell);
	float depth = readDepth(pixel);
	if (depth >= 1.0) {
		return 0.0;
	}
	vec3 tapPosition = readViewPosition(pixel, depth);
	float planeDistance = abs(dot(tapPosition - position, normal)) / planeTolerance;
	float normalWeight = pow(max(dot(readViewNormal(pixel), normal), 0.0), 8.0);
	return exp(-planeDistance * planeDistance) * normalWeight;
}
`;
// 가로, 세로 흐림. (반 해상도, 가우스 7 탭, 방향은 blurDirection)
const AMBIENT_OCCLUSION_BLUR_FRAGMENT_SHADER = AMBIENT_OCCLUSION_COMMON_CHUNK + AMBIENT_OCCLUSION_WEIGHT_CHUNK + `
uniform ivec2 blurDirection;
const float GAUSSIAN_WEIGHTS[4] = float[4](1.0, 0.8, 0.45, 0.2);
void main() {
	ivec2 cell = ivec2(gl_FragCoord.xy);
	ivec2 pixel = readSourcePixel(cell);
	float depth = readDepth(pixel);
	if (depth >= 1.0) {
		fragmentColor = vec4(1.0);
		return;
	}
	vec3 position = readViewPosition(pixel, depth);
	vec3 normal = readViewNormal(pixel);
	float occlusionSum = 0.0;
	float weightSum = 0.0;
	for (int offset = -3; offset <= 3; ++offset) {
		float occlusion;
		float weight = GAUSSIAN_WEIGHTS[abs(offset)] * readTapWeight(position, normal, cell + blurDirection * offset, occlusion);
		occlusionSum += occlusion * weight;
		weightSum += weight;
	}
	fragmentColor = vec4(weightSum > 0.0001 ? occlusionSum / weightSum : 1.0, 0.0, 0.0, 1.0);
}
`;
// 온 해상도로 키우기. (화소에서 가까운 반 해상도 2 x 2 칸을 쌍선형 무게에 화소의 깊이와 노멀로 고른 무게를 곱해 섞는다, 세기를 걸고 깊이 24 비트를 gba 에)
// - 가로와 세로 흐림은 반 해상도에서 끝났으니 온 해상도 화소는 탭 넷만 읽는다. (유니티 URP 의 SSAO 처럼 흐림은 줄인 판에서, 키울 때는 깊이를 보는 쌍선형)
// - 몸 셰이더가 제 깊이와 견주어 같은 면일 때만 읽는다. (비치는 것, 선의 판에 없는 것은 어둡히지 않는다)
const AMBIENT_OCCLUSION_UPSAMPLE_FRAGMENT_SHADER = AMBIENT_OCCLUSION_COMMON_CHUNK + AMBIENT_OCCLUSION_WEIGHT_CHUNK + `
uniform float intensity;
vec3 packDepth(float depth) {
	float value = floor(depth * 16777215.0 + 0.5);
	float high = floor(value / 65536.0);
	float middle = floor((value - high * 65536.0) / 256.0);
	return vec3(high, middle, value - high * 65536.0 - middle * 256.0) / 255.0;
}
void main() {
	ivec2 pixel = ivec2(gl_FragCoord.xy);
	float depth = readDepth(pixel);
	if (depth >= 1.0) {
		fragmentColor = vec4(1.0);
		return;
	}
	vec3 position = readViewPosition(pixel, depth);
	vec3 normal = readViewNormal(pixel);
	vec2 point = (gl_FragCoord.xy - 0.5) / sourceScale;
	ivec2 baseCell = ivec2(floor(point));
	vec2 fraction = point - vec2(baseCell);
	float occlusionSum = 0.0;
	float weightSum = 0.0;
	for (int index = 0; index < 4; ++index) {
		ivec2 corner = ivec2(index & 1, index >> 1);
		float bilinear = (corner.x == 1 ? fraction.x : 1.0 - fraction.x) * (corner.y == 1 ? fraction.y : 1.0 - fraction.y);
		float occlusion;
		float weight = (bilinear + 0.0001) * readTapWeight(position, normal, baseCell + corner, occlusion);
		occlusionSum += occlusion * weight;
		weightSum += weight;
	}
	float visibility = weightSum > 0.0001 ? occlusionSum / weightSum : 1.0;
	fragmentColor = vec4(1.0 - intensity * (1.0 - visibility), packDepth(depth));
}
`;
// 가벼운 방식(AmbientOcclusionMethod.light)의 공용 머리.
// - 폰에서 재어 보면 기본 방식의 값은 반 해상도 GTAO 의 표본 48 개가 가장 크고, 흐림과 키우기가 화소마다 노멀과 깊이를 여러 번 읽는 것이 그 다음이다. 그래서 표본을 줄이고 뒤의 두 패스는 텍스처 하나로 끝낸다.
//   (한 프레임에 더 드는 값, 960 x 540: 아이폰 SE2 10.7 ms 에서 2.5 ms, 아이패드 미니 6 6.3 ms 에서 1.8 ms, 폴드3 8.4 ms 에서 2.9 ms, 선의 판을 그리는 값 0.6 ~ 0.8 ms 를 넣은 것)
// - 자리는 투영 행렬의 네 수(projectionDepth)와 화소의 비탈(viewScale)로 되돌린다. 원근과 직교를 함께 받는다. (보기 공간 자리 = (화소 x viewScale.xy + viewScale.zw) x w, z)
// - 셈한 칸은 r 에 보임, gba 에 깊이 24 비트를 쥔다. 뒤의 패스는 그 텍스처 하나만 읽어 가장자리를 지킨다.
// - readDistanceScale 은 깊이 차를 가장자리 문턱으로 재는 배율이다. 선형으로 읽은 깊이는 16 비트쯤만 믿을 수 있어 배율에 위 끝을 둔다. (먼 곳은 그만큼 문턱이 넓어진다)
const AMBIENT_OCCLUSION_LIGHT_COMMON_CHUNK = `#version 300 es
precision highp float;
uniform highp sampler2D lineTexture;
uniform highp sampler2D depthTexture;
uniform highp sampler2D occlusionTexture;
uniform mat3 viewRotation;
uniform vec4 projectionDepth;
uniform vec4 viewScale;
uniform vec2 sourceSize;
uniform vec2 sourceScale;
uniform vec2 occlusionSize;
uniform float depthScale;
out vec4 fragmentColor;
const vec3 DEPTH_UNPACK = vec3(16711680.0, 65280.0, 255.0) / 16777215.0;
vec3 packDepth(float depth) {
	float value = floor(depth * 16777215.0 + 0.5);
	float high = floor(value / 65536.0);
	float middle = floor((value - high * 65536.0) / 256.0);
	return vec3(high, middle, value - high * 65536.0 - middle * 256.0) / 255.0;
}
vec2 readViewDepth(float depth) {
	float clipDepth = depth * 2.0 - 1.0;
	float viewDepth = (projectionDepth.y - clipDepth * projectionDepth.w) / (clipDepth * projectionDepth.z - projectionDepth.x);
	return vec2(viewDepth, projectionDepth.z * viewDepth + projectionDepth.w);
}
float readDistanceScale(float depth) {
	float viewWidth = readViewDepth(depth).y;
	return min(depthScale * viewWidth * viewWidth, 20000.0);
}
vec3 readViewPosition(vec2 pixel, float depth) {
	vec2 viewDepth = readViewDepth(depth);
	return vec3((pixel * viewScale.xy + viewScale.zw) * viewDepth.y, viewDepth.x);
}
${AMBIENT_OCCLUSION_NORMAL_GLSL}`;
// 가벼운 GTAO. (기본 방식과 같은 지평선 적분을 칸마다 화면 방향 조각 하나, 양쪽으로 걸음 셋만 한다)
// - 조각의 각과 걸음 자리는 3 x 3 칸의 정렬된 무늬다. 뒤의 흐림이 아홉 각을 같은 몫으로 모으니 평평한 곳에 잡음이 남지 않는다.
// - 조각마다 트인 하늘의 몫으로 나눈 값을 쓴다. 그래서 트인 면은 어느 칸이나 1 이고, 윤곽에서 아홉 칸을 다 모으지 못해도 얼룩이 지지 않는다.
// - 조각 평면의 노멀은 보는 쪽(facing)과 조각 방향(tilt)의 두 성분으로 셈하고, 지평선의 각은 다항식 아크코사인으로 읽는다. (각을 다시 코사인으로 바꾸지 않는다)
// - 표본은 화소의 가운데에서 읽으니 가까운 표본은 조각 평면에서 벗어난다. 벗어난 만큼 접평면을 따라 옮겨(shift) 조각 평면에 놓는다. 그래서 기운 평면도 스스로 가리지 않는다.
// - 화면 밖 표본은 가리지 않는 것으로 본다.
// - 걸음이 적으면 지평선을 덜 찾아 옅어진다. 그만큼 가림에 OCCLUSION_GAIN 을 곱해 기본 방식과 평균 어둡기를 맞춘다. (트인 곳은 1 그대로)
const AMBIENT_OCCLUSION_LIGHT_FRAGMENT_SHADER = AMBIENT_OCCLUSION_LIGHT_COMMON_CHUNK + `
uniform float isPerspective;
uniform float radius;
uniform float pixelsPerUnit;
const int STEP_COUNT = 3;
const float PI = 3.14159265;
const float OCCLUSION_GAIN = 1.25;
const float SELF_OCCLUSION_LIMIT = 0.96;
float readAngle(float cosine) {
	float size = abs(cosine);
	float angle = (((-0.0187293 * size + 0.0742610) * size - 0.2121144) * size + 1.5707288) * sqrt(1.0 - size);
	return cosine < 0.0 ? PI - angle : angle;
}
float readHorizonCosine(vec3 position, vec3 viewVector, vec3 axis, vec3 shift, vec2 pixel, float lowCosine) {
	vec2 samplePixel = clamp(pixel, vec2(0.0), sourceSize - 1.0);
	vec3 delta = readViewPosition(samplePixel, texelFetch(depthTexture, ivec2(samplePixel), 0).r) - position;
	delta -= shift * dot(delta, axis);
	float lengthSquared = max(dot(delta, delta), 0.00000001);
	float inverseLength = inversesqrt(lengthSquared);
	float weight = samplePixel == pixel ? clamp((radius - lengthSquared * inverseLength) * 2.5 / radius, 0.0, 1.0) : 0.0;
	return mix(lowCosine, dot(delta, viewVector) * inverseLength, weight);
}
float readArc(float cosine, float cosineNormal, float sineNormal) {
	float sineSquared = 1.0 - cosine * cosine;
	return sineSquared * cosineNormal + (readAngle(cosine) - cosine * sqrt(sineSquared)) * sineNormal;
}
void main() {
	vec2 cell = floor(gl_FragCoord.xy);
	vec2 pixel = floor(cell * sourceScale + 0.5);
	float depth = texelFetch(depthTexture, ivec2(pixel), 0).r;
	fragmentColor = vec4(1.0);
	if (depth >= 1.0) {
		return;
	}
	fragmentColor.gba = packDepth(depth);
	vec3 position = readViewPosition(pixel, depth);
	float radiusPixels = min(radius * pixelsPerUnit / max(projectionDepth.z * position.z + projectionDepth.w, 0.0001), sourceSize.y * 0.25);
	if (radiusPixels < 1.0) {
		return;
	}
	vec3 normal = readViewNormal(ivec2(pixel));
	vec3 viewVector = isPerspective > 0.5 ? normalize(-position) : vec3(0.0, 0.0, 1.0);
	vec2 tile = mod(cell, 3.0);
	float tileIndex = tile.x + tile.y * 3.0;
	float stepOffset = (mod(tileIndex * 4.0, 9.0) + 0.5) / 9.0;
	float angle = (tileIndex + 0.5) * PI / 9.0;
	vec2 direction = vec2(cos(angle), sin(angle));
	float facing = max(dot(normal, viewVector), 0.0001);
	float lean = dot(direction, viewVector.xy);
	float inverseLean = inversesqrt(max(1.0 - lean * lean, 0.0001));
	float tilt = (dot(direction, normal.xy) - lean * facing) * inverseLean;
	float inverseLength = inversesqrt(facing * facing + tilt * tilt);
	float cosineNormal = min(facing * inverseLength, 1.0);
	float sineNormal = clamp(tilt * inverseLength, -1.0, 1.0);
	vec3 axis = cross(vec3(direction, 0.0), viewVector) * inverseLean;
	vec3 shift = (axis - normal * dot(axis, normal)) * inverseLength * inverseLength;
	float horizonCosine0 = -sineNormal;
	float horizonCosine1 = sineNormal;
	for (int stepIndex = 0; stepIndex < STEP_COUNT; ++stepIndex) {
		float fraction = (float(stepIndex) + stepOffset) / float(STEP_COUNT);
		vec2 offset = floor(direction * max(fraction * sqrt(fraction) * radiusPixels, float(stepIndex) + 1.0) + 0.5);
		horizonCosine0 = max(horizonCosine0, readHorizonCosine(position, viewVector, axis, shift, pixel + offset, -sineNormal));
		horizonCosine1 = max(horizonCosine1, readHorizonCosine(position, viewVector, axis, shift, pixel - offset, sineNormal));
	}
	float visibility = readArc(min(horizonCosine0, 1.0), cosineNormal, sineNormal) + readArc(min(horizonCosine1, 1.0), cosineNormal, -sineNormal);
	float openVisibility = 2.0 * (cosineNormal + abs(sineNormal) * readAngle(cosineNormal));
	fragmentColor.r = clamp(1.0 - OCCLUSION_GAIN * (1.0 - min(visibility / (openVisibility * SELF_OCCLUSION_LIMIT), 1.0)), 0.0, 1.0);
}
`;
// 가벼운 흐림. (한 번에 5 x 5 칸, 1, 2, 3, 2, 1 의 무게)
// - 세 칸 상자를 두 번 겹친 무게라 3 x 3 무늬가 평평한 곳에서 지워지고, 걸음이 적어 생기는 층도 풀린다.
// - 가운데에서 4/3 칸 떨어진 자리를 선형으로 읽으면 두 칸이 1 대 2 로 섞여 읽기 아홉 번이 스물다섯 칸을 모은다. 깊이를 나눠 담은 세 바이트는 더하기로만 풀리니 선형으로 섞은 뒤 풀어도 섞은 깊이가 된다.
// - 가장자리는 깊이만으로 지킨다. 가운데의 기울기는 양쪽 가운데 깊이 차가 작은 쪽으로 셈하고, 그 평면에서 벗어난 만큼 뺀다. (투영한 깊이는 화면에서 평면이 곧아 기울기가 같다)
// - 아홉 자리 가운데 버린 것이 있으면(물건의 윤곽) 이웃 칸을 하나씩 읽어 3 x 3 으로 다시 모은다. 윤곽을 걸친 자리를 통째로 버려 점이 남는 것을 막는다.
const AMBIENT_OCCLUSION_LIGHT_BLUR_FRAGMENT_SHADER = AMBIENT_OCCLUSION_LIGHT_COMMON_CHUNK + `
vec2 sumNeighbors(float depth, vec4 left, vec4 right, vec4 bottom, vec4 top, vec4 leftBottom, vec4 rightBottom, vec4 leftTop, vec4 rightTop) {
	vec4 sideDepth = vec4(dot(left.gba, DEPTH_UNPACK), dot(right.gba, DEPTH_UNPACK), dot(bottom.gba, DEPTH_UNPACK), dot(top.gba, DEPTH_UNPACK)) - depth;
	vec4 cornerDepth = vec4(dot(leftBottom.gba, DEPTH_UNPACK), dot(rightBottom.gba, DEPTH_UNPACK), dot(leftTop.gba, DEPTH_UNPACK), dot(rightTop.gba, DEPTH_UNPACK)) - depth;
	vec2 slope = vec2(abs(sideDepth.x) < abs(sideDepth.y) ? -sideDepth.x : sideDepth.y, abs(sideDepth.z) < abs(sideDepth.w) ? -sideDepth.z : sideDepth.w);
	float distanceScale = readDistanceScale(depth);
	vec4 sideWeight = clamp(1.5 - abs(sideDepth - vec4(-slope.x, slope.x, -slope.y, slope.y)) * distanceScale, 0.0, 1.0);
	vec4 cornerWeight = clamp(1.5 - abs(cornerDepth - vec4(-slope.x - slope.y, slope.x - slope.y, slope.y - slope.x, slope.x + slope.y)) * distanceScale, 0.0, 1.0);
	return vec2(dot(vec4(left.r, right.r, bottom.r, top.r), sideWeight) + dot(vec4(leftBottom.r, rightBottom.r, leftTop.r, rightTop.r), cornerWeight), dot(sideWeight, vec4(1.0)) + dot(cornerWeight, vec4(1.0)));
}
void main() {
	ivec2 cell = ivec2(gl_FragCoord.xy);
	vec4 center = texelFetch(occlusionTexture, cell, 0);
	fragmentColor = center;
	float depth = dot(center.gba, DEPTH_UNPACK);
	if (depth >= 1.0) {
		return;
	}
	vec2 middle = gl_FragCoord.xy / occlusionSize;
	vec2 low = (gl_FragCoord.xy - 4.0 / 3.0) / occlusionSize;
	vec2 high = (gl_FragCoord.xy + 4.0 / 3.0) / occlusionSize;
	vec2 neighbors = sumNeighbors(depth, textureLod(occlusionTexture, vec2(low.x, middle.y), 0.0), textureLod(occlusionTexture, vec2(high.x, middle.y), 0.0), textureLod(occlusionTexture, vec2(middle.x, low.y), 0.0), textureLod(occlusionTexture, vec2(middle.x, high.y), 0.0), textureLod(occlusionTexture, low, 0.0), textureLod(occlusionTexture, vec2(high.x, low.y), 0.0), textureLod(occlusionTexture, vec2(low.x, high.y), 0.0), textureLod(occlusionTexture, high, 0.0));
	if (neighbors.y < 7.9) {
		ivec2 lowCell = max(cell - 1, ivec2(0));
		ivec2 highCell = min(cell + 1, ivec2(occlusionSize) - 1);
		neighbors = sumNeighbors(depth, texelFetch(occlusionTexture, ivec2(lowCell.x, cell.y), 0), texelFetch(occlusionTexture, ivec2(highCell.x, cell.y), 0), texelFetch(occlusionTexture, ivec2(cell.x, lowCell.y), 0), texelFetch(occlusionTexture, ivec2(cell.x, highCell.y), 0), texelFetch(occlusionTexture, lowCell, 0), texelFetch(occlusionTexture, ivec2(highCell.x, lowCell.y), 0), texelFetch(occlusionTexture, ivec2(lowCell.x, highCell.y), 0), texelFetch(occlusionTexture, highCell, 0));
	}
	fragmentColor.r = (center.r + neighbors.x) / (1.0 + neighbors.y);
}
`;
// 가벼운 키우기. (결과 꼴은 기본 방식의 키우기와 같다)
// - 둘레 네 칸을 선형으로 한 번 읽어, 섞은 깊이가 이 화소의 깊이와 맞으면 그 보임을 쓴다. 화면의 거의 모든 화소가 여기서 끝난다.
// - 맞지 않으면(물건의 윤곽) 네 칸을 하나씩 읽어 쌍선형 무게에 깊이 차로 고른 무게를 곱해 섞는다.
const AMBIENT_OCCLUSION_LIGHT_UPSAMPLE_FRAGMENT_SHADER = AMBIENT_OCCLUSION_LIGHT_COMMON_CHUNK + `
uniform float intensity;
void main() {
	vec2 pixel = floor(gl_FragCoord.xy);
	float depth = texelFetch(depthTexture, ivec2(pixel), 0).r;
	fragmentColor = vec4(1.0);
	if (depth >= 1.0) {
		return;
	}
	vec2 point = pixel / sourceScale;
	vec4 smoothed = textureLod(occlusionTexture, (point + 0.5) / occlusionSize, 0.0);
	float visibility = smoothed.r;
	float distanceScale = readDistanceScale(depth);
	if (abs(dot(smoothed.gba, DEPTH_UNPACK) - depth) * distanceScale > 0.5) {
		ivec2 cell = ivec2(point);
		ivec2 nextCell = min(cell + 1, ivec2(occlusionSize) - 1);
		vec2 fraction = fract(point);
		vec4 leftBottom = texelFetch(occlusionTexture, cell, 0);
		vec4 rightBottom = texelFetch(occlusionTexture, ivec2(nextCell.x, cell.y), 0);
		vec4 leftTop = texelFetch(occlusionTexture, ivec2(cell.x, nextCell.y), 0);
		vec4 rightTop = texelFetch(occlusionTexture, nextCell, 0);
		vec4 depthDistance = (vec4(dot(leftBottom.gba, DEPTH_UNPACK), dot(rightBottom.gba, DEPTH_UNPACK), dot(leftTop.gba, DEPTH_UNPACK), dot(rightTop.gba, DEPTH_UNPACK)) - depth) * distanceScale;
		vec4 bilinear = vec4(1.0 - fraction.x, fraction.x, 1.0 - fraction.x, fraction.x) * vec4(1.0 - fraction.y, 1.0 - fraction.y, fraction.y, fraction.y);
		vec4 weight = (bilinear + 0.001) / (depthDistance * depthDistance + 0.01);
		visibility = dot(vec4(leftBottom.r, rightBottom.r, leftTop.r, rightTop.r), weight) / dot(weight, vec4(1.0));
	}
	fragmentColor = vec4(1.0 - intensity * (1.0 - visibility), packDepth(depth));
}
`;
// 캐릭터 캡슐 가림 셈. (언리얼 Capsule Shadows 의 캡슐 간접 가림 갈래, 캐릭터를 뼈 자리의 캡슐로 보고 둘레 바닥과 벽을 엷게 어둡힌다)
// - 캡슐마다 선분에서 화소와 가장 가까운 점 c 의 구로 가림을 센다. d = c - p, a = clamp(dot(n, d / |d|), 0, 1) x (r / |d|)^2 x (1 - smoothstep(최대 x 0.5, 최대, |d|)).
//   보임 = 캡슐마다 clamp(1 - a x 세기, 0, 1) 의 곱. (구 가림 해석식 Quilez 2006 https://iquilezles.org/articles/sphereao/ 를 캡슐로 넓힌 근사라 짐작이다, 셈 원문은 못 찾았다)
// - 자리와 노멀은 보기 공간이다. (캡슐은 그릴 때 보기 행렬로 옮겨 넘긴다) 유니폼 17 칸: 시작(xyz, w 반지름) 8, 끝(xyz, w 최대 거리) 8, 개수와 세기.
const AMBIENT_OCCLUSION_CAPSULE_CHUNK = `
uniform vec4 capsuleStarts[8];
uniform vec4 capsuleEnds[8];
uniform vec2 capsuleParameters;
float readCapsuleVisibility(vec3 position, vec3 normal) {
	float visibility = 1.0;
	int capsuleCount = int(capsuleParameters.x + 0.5);
	for (int index = 0; index < 8; ++index) {
		if (index >= capsuleCount) {
			break;
		}
		vec3 start = capsuleStarts[index].xyz;
		vec3 segment = capsuleEnds[index].xyz - start;
		float along = clamp(dot(position - start, segment) / max(dot(segment, segment), 0.000001), 0.0, 1.0);
		vec3 delta = start + segment * along - position;
		float capsuleDistance = max(length(delta), 0.0001);
		float radiusRatio = capsuleStarts[index].w / capsuleDistance;
		float maximumDistance = capsuleEnds[index].w;
		float occlusion = clamp(dot(normal, delta / capsuleDistance), 0.0, 1.0) * radiusRatio * radiusRatio * (1.0 - smoothstep(maximumDistance * 0.5, maximumDistance, capsuleDistance));
		visibility *= clamp(1.0 - occlusion * capsuleParameters.y, 0.0, 1.0);
	}
	return visibility;
}
`;
// 키우기의 마지막 줄과 캡슐 가림을 곱한 줄. (키우기에 캡슐 가림을 얹은 갈래는 키우기 글에서 이 줄만 바꾸고 main 앞에 캡슐 셈을 넣는다, 기본 키우기 글은 그대로)
const AMBIENT_OCCLUSION_UPSAMPLE_OUTPUT_LINE = "fragmentColor = vec4(1.0 - intensity * (1.0 - visibility), packDepth(depth));";
const AMBIENT_OCCLUSION_CAPSULE_UPSAMPLE_OUTPUT_LINE = "fragmentColor = vec4((1.0 - intensity * (1.0 - visibility)) * readCapsuleVisibility(position, normal), packDepth(depth));";
// 키우기에 캡슐 가림을 곱한 것. (GTAO 와 캡슐을 함께 켠 프레임, 결과 = 세기를 건 GTAO 보임 x 캡슐 보임)
const AMBIENT_OCCLUSION_CAPSULE_UPSAMPLE_FRAGMENT_SHADER = AMBIENT_OCCLUSION_UPSAMPLE_FRAGMENT_SHADER.replace("void main() {", AMBIENT_OCCLUSION_CAPSULE_CHUNK + "void main() {").replace(AMBIENT_OCCLUSION_UPSAMPLE_OUTPUT_LINE, AMBIENT_OCCLUSION_CAPSULE_UPSAMPLE_OUTPUT_LINE);
// 가벼운 키우기에 캡슐 가림을 곱한 것. (가벼운 방식의 GTAO 와 캡슐을 함께 켠 프레임)
const AMBIENT_OCCLUSION_LIGHT_CAPSULE_UPSAMPLE_OUTPUT_LINE = "fragmentColor = vec4((1.0 - intensity * (1.0 - visibility)) * readCapsuleVisibility(readViewPosition(pixel, depth), readViewNormal(ivec2(pixel))), packDepth(depth));";
const AMBIENT_OCCLUSION_LIGHT_CAPSULE_UPSAMPLE_FRAGMENT_SHADER = AMBIENT_OCCLUSION_LIGHT_UPSAMPLE_FRAGMENT_SHADER.replace("void main() {", AMBIENT_OCCLUSION_CAPSULE_CHUNK + "void main() {").replace(AMBIENT_OCCLUSION_UPSAMPLE_OUTPUT_LINE, AMBIENT_OCCLUSION_LIGHT_CAPSULE_UPSAMPLE_OUTPUT_LINE);
// 캡슐 가림만. (GTAO 를 끄고 캡슐만 켠 프레임, 선의 판 해상도로 키우기와 같은 판에 r 캡슐 보임, gba 깊이 24 비트를 쓴다)
const AMBIENT_OCCLUSION_CAPSULE_FRAGMENT_SHADER = AMBIENT_OCCLUSION_COMMON_CHUNK + AMBIENT_OCCLUSION_CAPSULE_CHUNK + `
vec3 packDepth(float depth) {
	float value = floor(depth * 16777215.0 + 0.5);
	float high = floor(value / 65536.0);
	float middle = floor((value - high * 65536.0) / 256.0);
	return vec3(high, middle, value - high * 65536.0 - middle * 256.0) / 255.0;
}
void main() {
	ivec2 pixel = ivec2(gl_FragCoord.xy);
	float depth = readDepth(pixel);
	if (depth >= 1.0) {
		fragmentColor = vec4(1.0);
		return;
	}
	fragmentColor = vec4(readCapsuleVisibility(readViewPosition(pixel, depth), readViewNormal(pixel)), packDepth(depth));
}
`;
// 캡슐 가림 캡슐 수 한도. (셰이더 배열 크기)
const CAPSULE_OCCLUSION_MAXIMUM_COUNT = 8;
// 캡슐 가림 유니폼 값을 담는 판. (그릴 때마다 채워 넘긴다, 시작과 끝 vec4 x 8)
const CAPSULE_OCCLUSION_START_VALUES = new System.Float32Array(CAPSULE_OCCLUSION_MAXIMUM_COUNT * 4);
const CAPSULE_OCCLUSION_END_VALUES = new System.Float32Array(CAPSULE_OCCLUSION_MAXIMUM_COUNT * 4);
// 깊이 림 기본값. (setDepthRim 에서 빠진 칸)
const DEPTH_RIM_DEFAULT_SETTINGS = System.Object.freeze({ isEnabled: false, width: 2, threshold: 0.1, strength: 1, lightDirectionAmount: 0 });
// 깊이 림 문턱의 아래 끝. (월드 길이, 0 이면 smoothstep 의 두 끝이 같아진다)
const DEPTH_RIM_MINIMUM_THRESHOLD = 0.0001;
// 선 번호마다의 세기 표의 너비. (선 번호 0 ~ SCREEN_OUTLINE_MAXIMUM_LINE_ID 를 128 x 128 칸에 하나씩, 화면 바깥선의 번호 색 표와 같은 자리)
const LINE_STRENGTH_TABLE_WIDTH = 128;
// 깊이 림 설정 다듬기. (빠진 칸과 수가 아닌 칸은 기본값, 폭과 세기는 0 이상, 해 쪽 몫은 0 ~ 1)
function readDepthRimSettings(options) {
	const source = options !== null && options !== undefined ? options : {};
	const readNumber = (name) => {
		const value = source[name];
		return typeof value === "number" && System.Number.isFinite(value) ? value : DEPTH_RIM_DEFAULT_SETTINGS[name];
	};
	const readVector = (value, defaultValue) => (value !== undefined && value !== null ? [value[0], value[1], value[2]] : defaultValue);
	return {
		isEnabled: typeof source.isEnabled === "boolean" ? source.isEnabled : DEPTH_RIM_DEFAULT_SETTINGS.isEnabled,
		width: System.Math.max(0, readNumber("width")),
		threshold: System.Math.max(DEPTH_RIM_MINIMUM_THRESHOLD, readNumber("threshold")),
		color: readVector(source.color, [1, 1, 1]),
		strength: System.Math.max(0, readNumber("strength")),
		lightDirectionAmount: System.Math.max(0, System.Math.min(1, readNumber("lightDirectionAmount"))),
		lightDirection: source.lightDirection !== undefined && source.lightDirection !== null ? Vector3.from(source.lightDirection).toArray() : null,
	};
}
// 깊이 림 셰이더. (몸을 다 그린 씬 판에 더하기 섞기로 그리는 전체 화면 패스, setDepthRim 머리말의 셈)
// - 화소에서 보기 노멀이 화면에서 기운 쪽으로 폭만큼 간 자리의 깊이가 문턱보다 더 멀면 테다. 빈 곳(깊이 1)은 끝없이 먼 것으로 본다.
//   옮김은 n.xy / max(|n.xy|, FACING_LIMIT) x 폭이다. n.xy 를 그대로 곱하면 둥근 물체가 화면에서 작을수록 테가 얇아지고, 늘 길이 1 로 맞추면 정면을 보는 평평한 면에 쪽이 없는 테가 선다.
// - 떨어진 정도는 보기 깊이의 차와, 가려진 쪽 화소의 접평면에서 잰 거리 가운데 작은 쪽이다. 접평면 거리는 비스듬히 보는 바닥이나 둥근 면처럼 이어진 면을 걸러 낸다.
//   (화면 바깥선이 가려진 실루엣을 잡는 셈과 같다, 노멀 8 비트 팔면체의 각 오차 x 두 자리 사이 거리를 두 배 빼 먼 바닥에 잔 테가 서지 않는다)
// - 깊이는 문턱만큼 앞으로 당겨 쓰고 깊이 시험(LEQUAL)을 켠다. 선의 판에 없는 것이 앞에 있으면 테가 그려지지 않는다.
const DEPTH_RIM_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
in vec2 fragmentTextureCoordinate;
uniform highp sampler2D lineTexture;
uniform highp sampler2D depthTexture;
uniform highp sampler2D lineStrengthTexture;
uniform float lineStrengthEnabled;
uniform mat4 inverseProjectionMatrix;
uniform mat3 viewRotation;
uniform vec4 projectionDepthRow;
uniform vec4 projectionRow;
uniform vec2 rimOffset;
uniform float rimThreshold;
uniform vec4 rimColor;
uniform vec2 rimLightDirection;
out vec4 fragmentColor;
const float NORMAL_ERROR = 0.033;
const float FACING_LIMIT = 0.5;
vec3 readViewPosition(ivec2 pixel, float depth, vec2 size) {
	vec2 point = (vec2(pixel) + 0.5) / size;
	vec4 position = inverseProjectionMatrix * vec4(point * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
	return position.xyz / position.w;
}
vec3 readViewNormal(vec2 encoded) {
	vec2 folded = encoded * 2.0 - 1.0;
	vec3 normal = vec3(folded.x, 1.0 - abs(folded.x) - abs(folded.y), folded.y);
	float fold = max(-normal.y, 0.0);
	normal.x += normal.x >= 0.0 ? -fold : fold;
	normal.z += normal.z >= 0.0 ? -fold : fold;
	return normalize(viewRotation * normal);
}
void main() {
	ivec2 lastPixel = textureSize(lineTexture, 0) - 1;
	vec2 size = vec2(lastPixel + 1);
	ivec2 pixel = clamp(ivec2(fragmentTextureCoordinate * size), ivec2(0), lastPixel);
	float depth = texelFetch(depthTexture, pixel, 0).r;
	if (depth >= 1.0) {
		discard;
	}
	vec4 line = texelFetch(lineTexture, pixel, 0);
	float strength = 1.0;
	if (lineStrengthEnabled > 0.5) {
		int id = int(line.b * 255.0 + 0.5) + (int(line.a * 255.0 + 0.5) & 63) * 256;
		strength = texelFetch(lineStrengthTexture, ivec2(id % ${LINE_STRENGTH_TABLE_WIDTH}, id / ${LINE_STRENGTH_TABLE_WIDTH}), 0).r;
	}
	vec3 normal = readViewNormal(line.rg);
	vec3 position = readViewPosition(pixel, depth, size);
	vec2 side = normal.xy / max(length(normal.xy), FACING_LIMIT);
	ivec2 sidePixel = clamp(ivec2(floor(vec2(pixel) + 0.5 + side * rimOffset)), ivec2(0), lastPixel);
	float sideDepth = texelFetch(depthTexture, sidePixel, 0).r;
	float separation = 1.0e9;
	if (sideDepth < 1.0) {
		vec3 offset = position - readViewPosition(sidePixel, sideDepth, size);
		vec3 sideNormal = readViewNormal(texelFetch(lineTexture, sidePixel, 0).rg);
		separation = min(offset.z, abs(dot(offset, sideNormal)) - NORMAL_ERROR * length(offset));
	}
	float rim = smoothstep(rimThreshold, rimThreshold * 1.5, separation);
	float light = mix(1.0, smoothstep(0.0, 0.3, dot(normal.xy, rimLightDirection)), rimColor.w);
	float amount = rim * light * strength;
	if (amount <= 0.0) {
		discard;
	}
	vec4 nearPosition = vec4(position.xy, position.z + rimThreshold, 1.0);
	float nearW = dot(projectionRow, nearPosition);
	gl_FragDepth = nearW > 0.0 ? clamp(dot(projectionDepthRow, nearPosition) / nearW * 0.5 + 0.5, 0.0, 1.0) : 0.0;
	fragmentColor = vec4(rimColor.rgb * amount, 0.0);
}
`;

// 합성 셰이더에 정의 줄 넣기. (#version 다음 줄에 정의마다 한 줄)
function addCompositeDefines(source, defineList) {
	if (defineList.length === 0) {
		return source;
	}
	const lineEnd = source.indexOf("\n");
	let defineText = "";
	for (const defineName of defineList) {
		defineText += "#define " + defineName + "\n";
	}
	return source.slice(0, lineEnd + 1) + defineText + source.slice(lineEnd + 1);
}

// 알파를 나르는 합성의 정의. (합성 프로그램 표에서 불투명 합성과 가르는 이름, 셰이더 글은 COMPOSITE_ALPHA_FRAGMENT_SHADER)
const ALPHA_OUTPUT_DEFINE = "TOON_ALPHA_OUTPUT";
// 색 표의 텍스처 유닛. (합성은 씬 0, 블룸 1, 깊이 2 를 쓴다)
const COLOR_LOOKUP_TEXTURE_UNIT = 3;
// 색 표 크기 한도. (Adobe Cube LUT Specification 1.0 의 3D 표 N 은 2 ~ 256)
const COLOR_LOOKUP_MINIMUM_SIZE = 2;
const COLOR_LOOKUP_MAXIMUM_SIZE = 256;
// .cube 숫자 꼴. (명세 5.4: 10 진수, 부호, 정수부나 소수부나 둘 다, e 나 E 지수)
const CUBE_NUMBER_PATTERN = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
// 톤매핑 곡선마다 기본 흰 점. (hable 은 Hable 2010 의 W, reinhard 는 Reinhard 2002 식 4 의 Lwhite, 노출을 곱한 선형 값)
const TONE_MAPPING_DEFAULT_WHITE_POINT_TABLE = System.Object.freeze({ hable: 11.2, reinhard: 4 });
// 톤매핑 곡선마다 합성 셰이더 정의. (aces 는 정의 없음)
const TONE_MAPPING_DEFINE_TABLE = System.Object.freeze({ aces: null, neutral: "TOON_TONE_MAPPING_NEUTRAL", hable: "TOON_TONE_MAPPING_HABLE", reinhard: "TOON_TONE_MAPPING_REINHARD", linear: "TOON_TONE_MAPPING_LINEAR" });

// 글레어 기본값. (setGlare 에서 빠진 칸, Kawase 2003 이 권한 감쇠 0.9 ~ 0.95 와 패스 2 ~ 3)
const GLARE_DEFAULT_SETTINGS = System.Object.freeze({ isEnabled: false, streakCount: 4, passCount: 3, attenuation: 0.95, strength: 0.5, rotation: 0 });
// 글레어 줄 수와 패스 수 한도. (Kawase 2003 의 2, 4, 6, 8 방향, 패스 4 면 한 줄이 4^4 = 256 텍셀)
const GLARE_MINIMUM_STREAK_COUNT = 2;
const GLARE_MAXIMUM_STREAK_COUNT = 8;
const GLARE_MINIMUM_PASS_COUNT = 1;
const GLARE_MAXIMUM_PASS_COUNT = 4;
// 글레어 패스마다 표본 수. (Kawase 2003 의 텍스처 단 0 ~ 3, 패스마다 걸음이 이 수의 거듭제곱으로 는다)
const GLARE_SAMPLE_COUNT = 4;
// 글레어 밝은 곳 뽑기. (씬을 1/4 해상도로 줄이며 2 x 2 묶음 넷마다 블룸 문턱을 걸고 평균, 블룸의 밝은 곳 판을 1/4 로 줄인 것과 같다)
// - thresholdSettings: x 문턱 시작(다단 블룸은 문턱), y 문턱 끝(다단 블룸은 무릎), z 0 이면 기본 블룸의 smoothstep, 1 이면 다단 블룸의 부드러운 무릎.
const GLARE_EXTRACT_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sceneTexture;
uniform vec2 sceneTexel;
uniform vec3 thresholdSettings;
out vec4 outputColor;
vec3 readBright(vec2 offset) {
	vec3 color = max(texture(sceneTexture, fragmentTextureCoordinate + sceneTexel * offset).rgb, vec3(0.0));
	float brightness = max(color.r, max(color.g, color.b));
	if (thresholdSettings.z < 0.5) {
		return color * smoothstep(thresholdSettings.x, thresholdSettings.y, brightness);
	}
	float knee = thresholdSettings.y;
	float soft = clamp(brightness - thresholdSettings.x + knee, 0.0, 2.0 * knee);
	soft = soft * soft / (4.0 * knee + 0.00001);
	return color * (max(soft, brightness - thresholdSettings.x) / max(brightness, 0.00001));
}
void main() {
	vec3 color = readBright(vec2(-1.0, -1.0)) + readBright(vec2(1.0, -1.0)) + readBright(vec2(-1.0, 1.0)) + readBright(vec2(1.0, 1.0));
	outputColor = vec4(color * 0.25, 0.0);
}
`;
// 글레어 줄 한 패스. (Kawase 2003 Light streak: n 번째 패스는 b = 4^(n-1) 텍셀 걸음으로 표본 s = 0 ~ 3 을 읽어 무게 a^(b x s) 로 더한다, 무게는 그 합으로 나눠 넘긴다)
// - 그리는 화소에서 줄 방향의 거꾸로 읽어 밝은 점의 빛이 줄 방향으로 뻗는다. 판 밖 표본은 0 이다. (가장자리 화소가 줄로 늘어나지 않게)
const GLARE_STREAK_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D sourceTexture;
uniform vec2 sampleStep;
uniform vec4 sampleWeights;
out vec4 outputColor;
void main() {
	vec3 color = vec3(0.0);
	for (int sampleIndex = 0; sampleIndex < 4; ++sampleIndex) {
		vec2 sampleCoordinate = fragmentTextureCoordinate - sampleStep * float(sampleIndex);
		vec2 inside = step(vec2(0.0), sampleCoordinate) * step(sampleCoordinate, vec2(1.0));
		color += textureLod(sourceTexture, sampleCoordinate, 0.0).rgb * (sampleWeights[sampleIndex] * inside.x * inside.y);
	}
	outputColor = vec4(color, 0.0);
}
`;
// 글레어 얹기. (1/4 해상도 줄의 합을 쌍선형으로 키워 세기(strength / 줄 수)를 곱해 블룸 판에 더하기 섞기로 얹는다)
const GLARE_ADD_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D glareTexture;
uniform float glareStrength;
out vec4 outputColor;
void main() {
	outputColor = vec4(texture(glareTexture, fragmentTextureCoordinate).rgb * glareStrength, 0.0);
}
`;
// 품질 단계를 따르는 항목. (처음은 모두 따른다, 설정 함수를 부르거나 생성 옵션으로 주면 그 항목은 따르지 않는다. hdr 은 생성 때만 읽는다)
const QUALITY_FOLLOWING_ITEM_LIST = System.Object.freeze([QualityItem.postProcessMsaaSampleCount, QualityItem.fxaa, QualityItem.ambientOcclusion, QualityItem.ambientOcclusionMethod, QualityItem.ambientOcclusionResolutionScale, QualityItem.depthRim, QualityItem.screenSpaceReflection, QualityItem.screenSpaceReflectionResolutionScale, QualityItem.screenSpaceReflectionStepCount, QualityItem.bloomHighPrecision, QualityItem.bloomResolutionScale, QualityItem.bloomMaximumIterationCount, QualityItem.hdr, QualityItem.glareStreakCount, QualityItem.glarePassCount]);
// 블룸 시작 해상도 배율의 범위와 기본값. (BloomEffect, MultiLevelBloomEffect 의 setResolutionScale 과 같은 범위, 기본은 반 해상도)
const BLOOM_RESOLUTION_SCALE_MINIMUM = 0.25;
const BLOOM_RESOLUTION_SCALE_MAXIMUM = 1;
const BLOOM_RESOLUTION_SCALE_DEFAULT = 0.5;
// 블룸 반복 수 상한의 가장 큰 값. (0 은 제한 없음)
const BLOOM_MAXIMUM_ITERATION_COUNT_LIMIT = 16;
// 글레어 줄 수 다듬기. (정수로 반올림해 한도 안)
function readGlareStreakCount(streakCount) {
	return System.Math.max(GLARE_MINIMUM_STREAK_COUNT, System.Math.min(GLARE_MAXIMUM_STREAK_COUNT, System.Math.round(streakCount)));
}
// 글레어 패스 수 다듬기. (정수로 반올림해 한도 안)
function readGlarePassCount(passCount) {
	return System.Math.max(GLARE_MINIMUM_PASS_COUNT, System.Math.min(GLARE_MAXIMUM_PASS_COUNT, System.Math.round(passCount)));
}
// 글레어 설정 다듬기. (빠진 칸과 수가 아닌 칸은 기본값, 줄 수와 패스 수는 정수로 반올림해 한도 안, 감쇠는 0 ~ 1, 세기는 0 이상)
function readGlareSettings(options) {
	const readNumber = (name) => {
		const value = options !== null && options !== undefined ? options[name] : undefined;
		return typeof value === "number" && System.Number.isFinite(value) ? value : GLARE_DEFAULT_SETTINGS[name];
	};
	const isEnabled = options !== null && options !== undefined && typeof options.isEnabled === "boolean" ? options.isEnabled : GLARE_DEFAULT_SETTINGS.isEnabled;
	return {
		isEnabled: isEnabled,
		streakCount: readGlareStreakCount(readNumber("streakCount")),
		passCount: readGlarePassCount(readNumber("passCount")),
		attenuation: System.Math.max(0, System.Math.min(1, readNumber("attenuation"))),
		strength: System.Math.max(0, readNumber("strength")),
		rotation: readNumber("rotation"),
	};
}


/**
 * 툰 후처리의 톤매핑 곡선. (PostProcessStack.setToneMapping, 노출을 곱한 선형 색을 0 ~ 1 로 접는다, 그 뒤 감마나 sRGB 곡선은 그대로)
 * - aces: ACES 근사. (Krzysztof Narkowicz 2016, 기본, 지금까지의 화면) 밝은 곳이 노랗게, 채도가 오르는 색조 이동이 있다.
 * - neutral: Khronos PBR Neutral. (https://github.com/KhronosGroup/ToneMapping/blob/main/PBR_Neutral/README.md 명세 식) 0.08 ~ 0.8 의 바탕색을 0.04 만 빼고 그대로 내고 색조가 바뀌지 않는다.
 * - hable: Uncharted 2 필름 곡선. (John Hable 2010, http://filmicworlds.com/blog/filmic-tonemapping-operators/ 의 A 0.15, B 0.50, C 0.10, D 0.20, E 0.02, F 0.30, 노출 배 2, 흰 점 W 기본 11.2)
 * - reinhard: Reinhard 확장 곡선. (Reinhard 외 2002 UUCS-02-001 식 4, L(1 + L / Lwhite²) / (1 + L), 흰 점 Lwhite 기본 4, 논문은 휘도에 걸고 여기서는 채널마다 건다)
 * - linear: 노출만 곱하고 0 ~ 1 로 자른다.
 * @example <caption>색조가 바뀌지 않는 곡선으로 바꾸기</caption>
 * import { PostProcessStack, ToneMapping } from "./vanilla.js";
 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180);
 * postProcess.setToneMapping(ToneMapping.neutral);
 * if (postProcess.getToneMapping() !== ToneMapping.neutral) {
 * 	throw new Error("tone mapping is not neutral");
 * }
 */
export const ToneMapping = System.Object.freeze({
	aces: "aces", // ACES 근사. (기본)
	neutral: "neutral", // Khronos PBR Neutral. (색조 이동 없음)
	hable: "hable", // Uncharted 2 필름 곡선. (흰 점 기본 11.2)
	reinhard: "reinhard", // Reinhard 확장 곡선. (흰 점 기본 4)
	linear: "linear", // 노출 뒤 자르기.
});


//==============================================================================
// .cube 글에서 색 표 읽기. (Adobe Cube LUT Specification 1.0 의 3D 표)
// - 명세: Adobe Cube LUT Specification 1.0 (2013, IRIDAS 가 2003 년에 지은 꼴을 적은 것)
//   https://wwwimages2.adobe.com/content/dam/acom/en/products/speedgrade/cc/pdfs/cube-lut-specification-1.0.pdf
//   열쇠말 TITLE "글", DOMAIN_MIN r g b (빠지면 0 0 0), DOMAIN_MAX r g b (빠지면 1 1 1), LUT_3D_SIZE N (2 ~ 256) 이 표 앞에 한 번씩 오고,
//   표는 N x N x N 줄의 "빨강 초록 파랑" 출력 값이다. 빨강 번호가 가장 빨리, 파랑 번호가 가장 늦게 바뀐다. (C 번호로 r + N x g + N x N x b)
//   입력의 아래 끝과 위 끝(DOMAIN_MIN, DOMAIN_MAX)이 첫 칸과 끝 칸이고 그 사이를 고르게 나눈다. 출력 값은 0 ~ 1 밖이어도 된다.
//   # 로 시작하는 줄은 주석이다. 줄 앞뒤의 공백과 탭은 건너뛴다.
// - 명세는 줄 나눔을 LF 로 정하지만, CR 이나 CR LF 로 쓴 파일도 있다고 적어 두어 그것도 받는다.
// - 1D 표(LUT_1D_SIZE)는 받지 않고 던진다. 명세에 없는 열쇠말(표 앞)은 건너뛴다. (ffmpeg 의 lut3d 처럼, 다른 도구가 쓰는 줄)
// - 틀린 꼴은 던진다: 크기가 2 ~ 256 밖, 표 줄 수가 N³ 이 아님, 숫자가 아님, 아래 끝이 위 끝보다 작지 않음, 같은 열쇠말 두 번, 표 뒤의 열쇠말.
// - 명세는 3D 표를 사면체 보간으로 읽으라고 권한다. PostProcessStack 은 유니티, 언리얼의 색 표처럼 GPU 의 3선형 거르기로 읽는다.
//==============================================================================
/**
 * @param { string } text - .cube 파일 글.
 * @returns { object } { size, data: Float32Array (N x N x N x 3, 빨강 번호가 가장 빨리), domainMinimum: [r, g, b], domainMaximum: [r, g, b], title: string | null }
 * @example <caption>빨강과 파랑을 바꾸는 2 칸 표를 읽어 후처리에 걸기</caption>
 * import { PostProcessStack, readCubeColorLookup } from "./vanilla.js";
 * const cubeText = [
 * 	"TITLE \"swap red and blue\"",
 * 	"LUT_3D_SIZE 2",
 * 	"0 0 0",
 * 	"0 0 1",
 * 	"0 1 0",
 * 	"0 1 1",
 * 	"1 0 0",
 * 	"1 0 1",
 * 	"1 1 0",
 * 	"1 1 1",
 * ].join("\n");
 * const colorLookup = readCubeColorLookup(cubeText);
 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180);
 * const colorLookupTexture = postProcess.createColorLookupTexture(colorLookup);
 * postProcess.setColorLookup(colorLookupTexture, 1, colorLookup);
 */
export function readCubeColorLookup(text) {
	const lineList = System.String(text).split(/\r\n|\r|\n/);
	const keywordSet = new System.Set();
	let title = null;
	let size = 0;
	let data = null;
	let dataCount = 0;
	const domainMinimum = [0, 0, 0];
	const domainMaximum = [1, 1, 1];
	const readNumber = (token, lineNumber) => {
		if (!CUBE_NUMBER_PATTERN.test(token)) {
			throw new System.Error("readCubeColorLookup: " + lineNumber + " 줄의 '" + token + "' 은 숫자가 아니다");
		}
		return System.Number(token);
	};
	for (let lineIndex = 0; lineIndex < lineList.length; ++lineIndex) {
		const line = lineList[lineIndex].trim();
		const lineNumber = lineIndex + 1;
		if (line.length === 0 || line.startsWith("#")) {
			continue;
		}
		const tokenList = line.split(/[ \t]+/);
		const keyword = tokenList[0];
		if (/^[A-Za-z_]/.test(keyword)) {
			if (dataCount > 0) {
				throw new System.Error("readCubeColorLookup: " + lineNumber + " 줄의 열쇠말 " + keyword + " 이 표 뒤에 있다");
			}
			if (keywordSet.has(keyword)) {
				throw new System.Error("readCubeColorLookup: 열쇠말 " + keyword + " 이 두 번 있다");
			}
			keywordSet.add(keyword);
			if (keyword === "TITLE") {
				const titleText = line.slice(keyword.length).trim();
				title = titleText.length >= 2 && titleText.startsWith("\"") && titleText.endsWith("\"") ? titleText.slice(1, -1) : titleText;
			}
			else if (keyword === "DOMAIN_MIN" || keyword === "DOMAIN_MAX") {
				if (tokenList.length !== 4) {
					throw new System.Error("readCubeColorLookup: " + lineNumber + " 줄의 " + keyword + " 은 숫자 셋이어야 한다");
				}
				const domain = keyword === "DOMAIN_MIN" ? domainMinimum : domainMaximum;
				for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
					domain[channelIndex] = readNumber(tokenList[channelIndex + 1], lineNumber);
				}
			}
			else if (keyword === "LUT_3D_SIZE") {
				const sizeValue = tokenList.length === 2 ? readNumber(tokenList[1], lineNumber) : System.Number.NaN;
				if (!System.Number.isInteger(sizeValue) || sizeValue < COLOR_LOOKUP_MINIMUM_SIZE || sizeValue > COLOR_LOOKUP_MAXIMUM_SIZE) {
					throw new System.Error("readCubeColorLookup: LUT_3D_SIZE 는 2 ~ 256 의 정수여야 한다 (" + line + ")");
				}
				size = sizeValue;
				data = new System.Float32Array(size * size * size * 3);
			}
			else if (keyword === "LUT_1D_SIZE") {
				throw new System.Error("readCubeColorLookup: 1D 표(LUT_1D_SIZE)는 받지 않는다");
			}
			continue;
		}
		if (data === null) {
			throw new System.Error("readCubeColorLookup: " + lineNumber + " 줄의 표 앞에 LUT_3D_SIZE 가 없다");
		}
		if (tokenList.length !== 3) {
			throw new System.Error("readCubeColorLookup: " + lineNumber + " 줄의 표 값은 숫자 셋이어야 한다");
		}
		if (dataCount >= size * size * size) {
			throw new System.Error("readCubeColorLookup: 표 줄이 " + size + "³ 보다 많다");
		}
		for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
			data[dataCount * 3 + channelIndex] = readNumber(tokenList[channelIndex], lineNumber);
		}
		dataCount += 1;
	}
	if (data === null) {
		throw new System.Error("readCubeColorLookup: LUT_3D_SIZE 가 없다");
	}
	if (dataCount !== size * size * size) {
		throw new System.Error("readCubeColorLookup: 표 줄이 " + dataCount + " 이고 " + size + "³ = " + (size * size * size) + " 이어야 한다");
	}
	for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
		if (!(domainMinimum[channelIndex] < domainMaximum[channelIndex])) {
			throw new System.Error("readCubeColorLookup: DOMAIN_MIN 이 DOMAIN_MAX 보다 작아야 한다");
		}
	}
	return { size: size, data: data, domainMinimum: domainMinimum, domainMaximum: domainMaximum, title: title };
}

//==============================================================================
// 띠 그림에서 색 표 읽기. (가로로 N 칸을 이은 너비 N x N, 높이 N 의 그림, 칸 i 가 파랑 번호 i)
// - 칸 안에서 가로가 빨강 번호, 세로가 초록 번호다. 유니티 URP 의 Color Lookup(높이 N, 너비 N x N, sRGB 가 아닌 텍스처, 프로젝트의 LUT 크기 16 이나 32)과
//   언리얼의 색 표(16 x 16 x 16 을 펼친 256 x 16, 기본 그림 RGBTable16x1.png)가 같은 꼴이다.
// - 초록의 방향: 언리얼의 RGBTable16x1.png 는 맨 윗줄이 초록 0 이고(기본), 유니티의 NeutralLdrLut.png(1024 x 32)는 맨 아랫줄이 초록 0 이다. (options.isBottomUp: true)
//   두 그림의 화소를 읽어 확인했다. (언리얼: 문서 Using Lookup Tables for Color Grading 의 첨부, 유니티: Unity-Technologies/PostProcessing v2 의 PostProcessing/Textures/LUTs)
// - 그림 화소는 색 변환 없이 읽어야 한다. 이미지 요소는 브라우저가 파일의 색 프로필로 바꿔 그릴 수 있어서,
//   createImageBitmap(파일, { colorSpaceConversion: "none", premultiplyAlpha: "none" }) 로 만든 ImageBitmap 이나 { width, height, data } 를 넘긴다.
// - 너비가 높이의 제곱이 아니거나 높이가 2 보다 작으면 던진다.
//==============================================================================
/**
 * @param { object } source - ImageBitmap, 캔버스, 이미지, ImageData 나 { width, height, data: Uint8Array | Uint8ClampedArray (RGBA, 0 ~ 255) | Float32Array (RGBA, 0 ~ 1) }. (맨 윗줄부터)
 * @param { object | null } [options] - { isBottomUp (기본 false 면 맨 윗줄이 초록 0, true 면 맨 아랫줄이 초록 0) }
 * @returns { object } { size, data: Float32Array (N x N x N x 3, 빨강 번호가 가장 빨리), domainMinimum: [0, 0, 0], domainMaximum: [1, 1, 1], title: null }
 * @example <caption>항등 띠 그림(4 칸)을 지어 읽기</caption>
 * import { readStripColorLookup } from "./vanilla.js";
 * const size = 4;
 * const width = size * size;
 * const data = new Uint8Array(width * size * 4);
 * for (let y = 0; y < size; ++y) {
 * 	for (let x = 0; x < width; ++x) {
 * 		const offset = (y * width + x) * 4;
 * 		data[offset] = Math.round((x % size) * 255 / (size - 1));
 * 		data[offset + 1] = Math.round(y * 255 / (size - 1));
 * 		data[offset + 2] = Math.round(Math.floor(x / size) * 255 / (size - 1));
 * 		data[offset + 3] = 255;
 * 	}
 * }
 * const colorLookup = readStripColorLookup({ width: width, height: size, data: data });
 * if (colorLookup.size !== 4 || colorLookup.data.length !== 4 * 4 * 4 * 3) {
 * 	throw new Error("unexpected color lookup size");
 * }
 */
export function readStripColorLookup(source, options = null) {
	const isBottomUp = options !== null && options.isBottomUp === true;
	let width = 0;
	let height = 0;
	let pixels = null;
	if (System.ArrayBuffer.isView(source.data) && typeof source.width === "number" && typeof source.height === "number") {
		width = source.width;
		height = source.height;
		pixels = source.data;
	}
	else {
		width = typeof source.naturalWidth === "number" && source.naturalWidth > 0 ? source.naturalWidth : source.width;
		height = typeof source.naturalHeight === "number" && source.naturalHeight > 0 ? source.naturalHeight : source.height;
		const canvas = typeof System.OffscreenCanvas === "function" ? new System.OffscreenCanvas(width, height) : System.document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const canvasRenderingContext = canvas.getContext("2d", { willReadFrequently: true });
		canvasRenderingContext.drawImage(source, 0, 0);
		pixels = canvasRenderingContext.getImageData(0, 0, width, height).data;
	}
	const size = height;
	if (!System.Number.isInteger(size) || size < COLOR_LOOKUP_MINIMUM_SIZE || size > COLOR_LOOKUP_MAXIMUM_SIZE || width !== size * size) {
		throw new System.Error("readStripColorLookup: 띠 그림은 높이 N(2 ~ 256), 너비 N x N 이어야 한다 (" + width + " x " + height + ")");
	}
	if (pixels.length < width * height * 4) {
		throw new System.Error("readStripColorLookup: 화소 자료가 너비 x 높이 x 4 보다 짧다");
	}
	const scale = pixels instanceof System.Float32Array ? 1 : 1 / 255;
	const data = new System.Float32Array(size * size * size * 3);
	for (let blueIndex = 0; blueIndex < size; ++blueIndex) {
		for (let greenIndex = 0; greenIndex < size; ++greenIndex) {
			const rowIndex = isBottomUp ? size - 1 - greenIndex : greenIndex;
			for (let redIndex = 0; redIndex < size; ++redIndex) {
				const pixelOffset = (rowIndex * width + blueIndex * size + redIndex) * 4;
				const dataOffset = (redIndex + size * greenIndex + size * size * blueIndex) * 3;
				data[dataOffset] = pixels[pixelOffset] * scale;
				data[dataOffset + 1] = pixels[pixelOffset + 1] * scale;
				data[dataOffset + 2] = pixels[pixelOffset + 2] * scale;
			}
		}
	}
	return { size: size, data: data, domainMinimum: [0, 0, 0], domainMaximum: [1, 1, 1], title: null };
}


//==============================================================================
// 후처리 묶음. (실수 렌더 타겟에 그린 선형 색을 블룸, 노출, 톤매핑, 감마로 화면에 낸다, 옛 이름 ToonPostProcess 는 같은 클래스)
// - 셰이딩 모형과 상관없는 공통 후처리다. (HDR, 톤 매핑, 블룸, 글레어, GTAO, 캡슐 가림, 색 표, FXAA, 유니티 URP 의 후처리 묶음 자리)
// - RenderTarget(반정밀 실수 색, 깊이), BloomEffect(또는 MultiLevelBloomEffect), FullscreenPass 를 엮는다.
// - 사용: ToonRenderer.setHdrOutput(true) 뒤 begin(바탕 선형 색) → ToonRenderer 로 그리기 → end(낼 프레임버퍼, 뷰포트)
//   end 는 (멀티샘플이면 풀고) 블룸을 셈하고 톤매핑한 색을 낼 프레임버퍼(null 이면 화면)에 그린다.
// - 생성 옵션: new PostProcessStack(gl, 너비, 높이, { sampleCount, useFloatColor, depthBits, useDepthTexture }) (옵션이 없으면 지금과 같은 RGBA16F, 깊이 16, 멀티샘플 없음)
//   sampleCount 가 2 이상이면 씬을 멀티샘플(MSAA) 렌더버퍼에 그리고 end 앞에서 텍스처로 푼다. 기기가 받는 수로 맞춘다. (getSampleCount, setSampleCount)
//   depthBits 24 는 깊이 24 비트. (먼 면이 먼 장면) useDepthTexture 는 씬 깊이를 텍스처로 남긴다. (setLitArea 가 쓴다)
//   useStencil 은 씬 판에 스텐실 8 비트를 붙인다. (그리기 꼴이나 재질의 StencilState 를 이 판에 그릴 때, 깊이는 24 비트가 된다) begin 이 스텐실도 0 으로 비우고, 후처리 뒤 그리기도 장면의 스텐실을 읽고 쓴다.
//   2D 스텐실 자르기 안에서 begin 해도 씬 판에는 자르기가 걸리지 않고, end 가 출력에 낼 때 다시 걸린다.
// - 색 공간: 씬 렌더 타겟에는 선형 색을 쓴다. (ToonRenderer.setHdrOutput(true), ScreenOutline.setHdrOutput(true), ToonVfx 색도 선형으로 본다)
//   감마를 건 색 g 를 실수 판에 쓰고 합성에서 g^2.2 로 되돌리던 게임은 그 값을 미리 선형으로 바꿔 넘긴다. 색은 c^2.2, 감마 쪽에서 곱하던 밝기 배 k 는 선형 k^2.2 다.
//   (예: 1.37 은 선형 2, 1.6 은 2.81, 2.08 은 5, 밝기 1.6 에 배 1.6 이면 (1.6 x 1.6)^2.2 = 7.9) 블룸 문턱과 무릎은 선형 밝기다.
//   이 예는 감마 쪽(감마를 건 색 g)에서 곱하던 배일 때만 맞다. 선형 색에 곱하던 배와 블룸 문턱, 무릎처럼 처음부터 선형인 값은 바꾸지 않고 그대로 넘긴다.
// - 실수 판을 못 쓰는 기기: useFloatColor(기본 true)여도 PostProcessStack.isFloatColorSupported 가 false 면 RGBA8 판으로 짓는다. (getUseFloatColor 가 false)
//   그때와 useFloatColor: false 는 LDR 길이다. 씬에는 화면 색(감마를 건 색, ToonRenderer.setHdrOutput(false))을 그리고, 합성은 톤매핑과 감마 없이 블룸을 더해 색 보정만 건다.
// - 캔버스 antialias: 이 후처리가 자기 MSAA 판(sampleCount)에 그리므로 쓰는 게임은 EngineConfiguration.antialias 를 false 로 짓는다.
//   true 면 캔버스 자체가 MSAA 라 화면에 옮기는 패스와 UI 가 표본마다 섞여 값이 더 든다. (맥미니 2560x1440 툰 후처리 장면 GPU 처리량 6.89 → 6.49 ms, 끈 판 6.81 → 5.22 ms)
//   예: engineConfiguration.antialias = false;
// - 블룸: 기본은 반 해상도 9 탭 가우시안(BloomEffect, 문턱 0.9 ~ 1.6, 주고받는 판 RGBA8, setBloomFloatColor 로 RGBA16F).
//   setBloomLevels(단 수, 문턱, 무릎) 로 단 수를 1 이상 주면 MultiLevelBloomEffect(반씩 줄였다 천막 꼴로 키우며 더함, 씬과 같은 정밀도의 판)로 바꾼다. 0 이면 기본으로 돌린다. 세기는 setBloom 이 둘 다에 쓴다.
// - 톤매핑은 ACES 근사(Krzysztof Narkowicz 2016, 원문이 CC0 또는 MIT 로 쓰게 함)다. 노출(setExposure)을 곱한 뒤 매핑하고 sRGB 감마를 건다.
//   setToneMapping(ToneMapping 곡선, { whitePoint }) 로 곡선을 고른다. (aces 기본, neutral 은 Khronos PBR Neutral, hable 은 Uncharted 2 필름, reinhard 는 Reinhard 확장, linear 는 자르기)
//   곡선마다 합성 프로그램을 정의로 따로 지어(처음 쓸 때) 고르지 않은 곡선의 셈은 들지 않는다. aces 는 지금까지와 같은 프로그램이다. LDR 길은 톤매핑을 하지 않는다.
//   감마 색 공간(기본)은 pow(1 / 2.2), 선형 색 공간(options.colorSpace 나 엔진의 ColorSpace.linear)은 sRGB 표준 곡선(IEC 61966-2-1)이다. (ToonRenderer 의 LDR 출력과 같은 곡선)
// - 색 보정: 감마를 건 뒤 밝기(setBrightness, 밝힌 자리 setLitArea 안은 1 쪽으로), 채도, 색조(밝기 1 로 맞춘 색을 곱함), 안개빛(어두운 곳을 그 색 쪽으로), 대비, 가장자리 어둡게 차례로 건다. (setColorGrade, setVignette)
//   기본은 밝기 1, 채도 1, 대비 1, 색조 0, 안개빛 0, 가장자리 0 이라 보정이 없다.
// - 색 표(LUT): setColorLookup(3D 텍스처, 세기, 입력 범위) 로 색 보정(대비) 뒤, 가장자리 어둡게 앞에서 화면 색을 색 표로 바꿔 세기만큼 섞는다. (유니티 URP 의 Color Lookup, 언리얼의 Color Grading LUT)
//   색 표는 .cube 글(readCubeColorLookup, DaVinci Resolve 같은 도구가 내보내는 꼴)이나 띠 그림(readStripColorLookup, 유니티와 언리얼의 꼴)을 읽어 createColorLookupTexture 로 3D 텍스처에 올린다.
//   색 표는 감마를 건 화면 색(0 ~ 1)을 받는다. 색 표를 만들 때 쓸 화면은 가장자리 어둡게를 0 으로 두고 찍는다. HDR 길과 LDR 길이 같은 자리다.
//   걸면 3D 텍스처 읽기 하나가 들고, 걸지 않으면(텍스처 null 이나 세기 0) 프로그램과 화면이 그대로다.
// - 해상도 배율: setResolutionScale(배율) 이면 씬 판을 출력 크기 x 배율로 짓고 end 의 뷰포트로 키워(선형 거르기) 낸다. (3D 만 낮춰 그리고 UI 는 기기 화소 그대로 둘 때, 기본 1)
// - 노드 사각형 안에 낼 때: resize(사각형 너비, 높이) → begin → 그리기(ToonRenderer 의 화면 사각형은 풀어 둔다) → end(null, [x, 드로잉 버퍼 높이 - y - 높이, 너비, 높이]).
// - 모서리 어둠(화면 공간 AO): setAmbientOcclusion(켬, 세기, 반지름, 해상도 배율, 직접 빛 몫) 로 켠다. (기본 꺼짐, 세기 0.5, 반지름 0.5 월드 길이, 반 해상도, 직접 빛 몫 0)
//   GTAO(Jimenez 2016)를 반 해상도로 셈하고, 접평면 거리와 노멀로 가장자리를 지키며 가로로 흐린 뒤 세로로 흐리며 온 해상도로 키운다. (잡음은 고정 무늬라 멈춘 화면은 흔들리지 않는다)
//   setAmbientOcclusionMethod(AmbientOcclusionMethod.light) 는 폰에 맞춘 가벼운 방식이다. 같은 GTAO 를 칸마다 표본 6 개로 셈하고 깊이만 보고 흐린다. (기본은 standard)
//   노멀과 깊이는 화면 바깥선(ScreenOutline)의 선의 판을 다시 쓴다. 바깥선이 없는 장면은 선은 긋지 않고 선의 판만 그리는 getAmbientOcclusionPrepass() 를 쓴다.
//   ToonDrawQueue.setPostProcess(이것) 이면 큐가 선의 판 뒤, 몸 앞에 drawAmbientOcclusion 을 부르고 렌더러에 결과를 건다. 몸 셰이더는 바탕빛(하늘과 땅 빛)에 곱하고, 직접 빛 몫만큼 해, 채움빛, 점광의 확산과 반사광에도 곱한다. (칸을 고른 뒤라 칸 경계는 그대로, 몫 0 이면 바탕빛에만)
//   엔진에 있던 AmbientOcclusionEffect 는 원근의 시야각과 가까운, 먼 면으로만 깊이를 풀고 RGB 월드 노멀과 커버리지 알파를 받는 반구 표본 꼴이라 직교 카메라와 선의 판(팔면체 노멀)에 맞지 않아 따로 짓는다.
//   setAmbientOcclusionColor(선형 색)는 다 가린 곳의 색(기본 검정), setAmbientOcclusionMultiBounce(true)는 바탕색으로 물드는 다중 반사다. 처음 값이면 몸 프로그램이 그대로다.
// - 캐릭터 캡슐 가림: setCapsuleOcclusion({ capsules, strength, maximumDistance }) 로 월드 캡슐(8 개까지, 게임이 뼈 자리로 프레임마다)을 건다. (기본 없음, 언리얼 Capsule Shadows 의 캡슐 간접 가림 갈래)
//   모서리 어둠의 키우기 패스가 화소의 자리와 노멀로 캡슐 가림을 곱해 같은 판에 쓴다. 모서리 어둠을 끄고 캡슐만 걸면 같은 판에 캡슐 가림만 쓰는 패스 하나를 그린다. 몸 셰이더는 그대로다.
// - 깊이 림: setDepthRim({ isEnabled, width, threshold, color, strength, lightDirectionAmount, lightDirection }) 로 윤곽 안쪽에 화면에서 일정한 폭의 밝은 테를 깊이 차로 그린다. (기본 꺼짐)
//   노멀과 깊이는 모서리 어둠처럼 선의 판을 읽는다. ToonDrawQueue.setPostProcess(이것) 이면 큐가 불투명한 것 뒤, 바깥선과 비치는 것 앞에 drawDepthRim 을 부른다. 합성 프로그램은 그대로다.
// - 표면 아래 흐림: setSubsurfaceScattering({ isEnabled, scatterWidth, falloffColor, strengthColor }) 로 피부 재질(SkinMaterial)이 받은 확산 빛만 흐린다. (기본 꺼짐) DrawQueue3D.setPostProcess(이것) 이면 줄이 불투명한 몸 바로 뒤에 그린다.
// - 화면 공간 반사: setScreenReflection({ isEnabled, resolutionScale, maximumSteps, thickness, maximumDistance, quantizeSteps, edgeFade, maximumRoughness }) 로 화면에 보이는 불투명한 것을 바닥이나 금속에 비춘다. (기본 꺼짐)
//   그리기 꼴 screenReflection 이나 LitMaterial 의 금속과 거칠기가 섞는 몫을 정한다. DrawQueue3D.setPostProcess(이것) 이면 줄이 불투명한 것과 하늘 뒤, 깊이 림과 바깥선과 비치는 것 앞에 drawScreenReflection 을 부른다. 합성 프로그램은 그대로다.
// - 렌즈 글레어(별빛 줄): setGlare({ isEnabled, streakCount, passCount, attenuation, strength, rotation }) 로 켠다. (기본 꺼짐)
//   블룸의 밝은 곳을 1/4 해상도로 줄여 줄마다 Kawase 2003 의 반복 방향 흐림을 걸고 블룸 판에 더하기 섞기로 얹는다. 블룸을 끄면 그리지 않는다. 합성의 샘플러는 그대로다.
// - 후처리 뒤 그리기: addAfterPostProcessPass(콜백) 로 이번 프레임 end 에서 합성(톤매핑, 블룸, 색 보정)을 마친 화면 위, FXAA 앞에 그린다. (유니티 URP 의 AfterRenderingPostProcessing)
//   씬 깊이를 붙여 장면에 가리게도, 깊이 시험을 꺼 늘 위에 보이게도 그린다. ToonDrawQueue 는 꼴의 afterPostProcess 와 단계 ToonDrawStage.afterPostProcess 로 이 자리에 보낸다.
// - 후처리 앞 그리기: addBeforePostProcessPass(콜백) 로 이번 프레임 end 에서 블룸과 톤매핑에 들어가기 앞, 씬 판(멀티샘플이면 멀티샘플 판, 씬 깊이)에 그린다. (유니티 URP 의 BeforeRenderingPostProcessing)
//   그린 것은 블룸, 톤매핑, 색 보정을 같이 받는다. 장면을 다 그린 뒤 그리기를 맡긴 다른 객체(그리기 줄 같은 것)가 end 를 부르는 길에서 쓴다.
// - 알파 출력: setAlphaOutput(true, 바탕 알파) 면 장면이 덮은 몫(알파)을 끝까지 날라 바탕이 비치게 낸다. (기본 꺼짐, 끄면 알파 1 로 마무리한다, 유니티 URP 의 Alpha Processing, 언리얼의 Alpha Output)
//   3D 아이콘 굽기(RenderTarget.bakeImage)와 바탕이 비치는 3D 뷰에 후처리를 쓸 때 켠다. 켠 것만 다른 합성, FXAA, 옮기기 프로그램을 쓴다.
// - 품질 단계: 엔진이 있으면 품질 항목 postProcessMsaaSampleCount, fxaa, ambientOcclusion, ambientOcclusionMethod, ambientOcclusionResolutionScale, depthRim, screenSpaceReflection, screenSpaceReflectionResolutionScale, screenSpaceReflectionStepCount, bloomHighPrecision,
//   bloomResolutionScale, bloomMaximumIterationCount, glareStreakCount, glarePassCount 를 begin 에서 따르고, hdr 은 생성 때 읽는다. (QualitySettings, 바뀜 차례 번호가 달라졌을 때만 건다)
//   그 항목의 설정 함수(setSampleCount, setFxaa, setAmbientOcclusion, setAmbientOcclusionMethod, setBloomFloatColor, setBloomResolutionScale, setBloomMaximumIterationCount, setGlare 의 줄 수와 패스 수)를 부르거나
//   생성 옵션으로 sampleCount 를 0 아닌 값으로, useFloatColor 를 false 로 주면 그 항목은 따르지 않는다. 다시 따르게 하려면 setQualityFollowing.
//   해상도 배율(setResolutionScale)은 품질 항목 renderScale 을 곱하지 않는다. (renderScale 은 ToonView3D 가 건다) 엔진이 없으면 따르지 않고 지금 값(보통 단계와 같음)을 쓴다.
// - 블룸 값 줄이기: setBloomResolutionScale(배율) 로 블룸 시작 해상도를(기본 반, 사분의 일까지), setBloomMaximumIterationCount(상한) 로 흐림 반복 수(기본 블룸의 흐림 쌍, 다단 블룸의 단 수)를 줄인다. (유니티 URP Bloom 의 Downscale, Max Iterations)
//==============================================================================
/**
 * @example <caption>3D 만 낮춰 그리고 색 보정 걸기</caption>
 * import { ToonRenderer, PostProcessStack } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const postProcess = new PostProcessStack(webGL2RenderingContext, 1280, 720, { depthBits: 24, useDepthTexture: true });
 * postProcess.setResolutionScale(0.75);
 * postProcess.setBloomLevels(5, 1, 0.25);
 * postProcess.setColorGrade(1.1, 1.05, [1, 0.9, 0.8], 0.3, [0.2, 0.25, 0.35], 0.15);
 * postProcess.setVignette(0.3);
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * renderer.setHdrOutput(postProcess.getUseFloatColor());
 */
export class PostProcessStack {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { RenderTarget } */ #sceneRenderTarget;
	/** @private @type { BloomEffect } */ #bloomEffect;
	/** @private @type { MultiLevelBloomEffect | null } */ #multiLevelBloomEffect; // 단 수를 주면 쓰는 다단 블룸.
	/** @private @type { FullscreenPass } */ #compositePass;
	/** @private @type { boolean } */ #useFloatColor; // 씬 판이 실수인지. (HDR 길)
	/** @private @type { number } */ #requestedSampleCount;
	/** @private @type { number } */ #depthBits;
	/** @private @type { boolean } */ #useDepthTexture;
	/** @private @type { boolean } */ #useStencil; // 씬 판에 스텐실을 붙이는지.
	/** @private @type { Array<number> | null } */ #outerStencilState; // begin 에 들어올 때 켜져 있던 스텐실 시험의 상태. (2D 스텐실 자르기, 씬 판에 그리는 동안 끄고 출력에 낼 때 다시 건다, 꺼져 있었으면 null)
	/** @private @type { number } */ #outputWidth; // resize 로 받은 출력 크기.
	/** @private @type { number } */ #outputHeight;
	/** @private @type { number } */ #resolutionScale;
	/** @private @type { number } */ #exposure;
	/** @private @type { number } */ #bloomStrength;
	/** @private @type { boolean } */ #isBloomEnabled;
	/** @private @type { number } */ #bloomThresholdStart; // 기본 블룸의 문턱 시작. (글레어도 쓴다)
	/** @private @type { number } */ #bloomThresholdEnd; // 기본 블룸의 문턱 끝.
	/** @private @type { number } */ #bloomThreshold; // 다단 블룸의 문턱.
	/** @private @type { number } */ #bloomKnee; // 다단 블룸의 무릎.
	/** @private @type { number } */ #brightness;
	/** @private @type { object | null } */ #litArea; // 밝힌 자리. ({ center, innerRadius, outerRadius, inverseViewProjectionElements })
	/** @private @type { number } */ #saturation;
	/** @private @type { number } */ #contrast;
	/** @private @type { Array<number> } */ #toneColor; // 밝기 1 로 맞춘 곱.
	/** @private @type { number } */ #toneAmount;
	/** @private @type { Array<number> } */ #hazeColor;
	/** @private @type { number } */ #hazeAmount;
	/** @private @type { number } */ #vignetteStrength;
	/** @private @type { boolean } */ #isFxaaEnabled; // 합성 뒤 FXAA 를 거는지.
	/** @private @type { number } */ #sharpenStrength; // FXAA 뒤 대비 적응 샤픈 세기. (0 이면 없음)
	/** @private @type { FullscreenPass | null } */ #fxaaPass; // FXAA 패스. (처음 켤 때 짓는다)
	/** @private @type { RenderTarget | null } */ #finishRenderTarget; // FXAA 가 읽는 합성 결과 판. (출력 크기 RGBA8, 처음 켤 때 짓는다)
	/** @private @type { object } */ #ambientOcclusion; // 모서리 어둠 설정. ({ isEnabled, intensity, radius, resolutionScale, directLightingStrength })
	/** @private @type { string } */ #ambientOcclusionMethod; // 모서리 어둠의 셈 방식. (AmbientOcclusionMethod, 기본 standard)
	/** @private @type { Array<number> } */ #ambientOcclusionColor; // 모서리 어둠의 색. (선형, 기본 검정)
	/** @private @type { boolean } */ #isAmbientOcclusionMultiBounce; // 모서리 어둠이 바탕색으로 물드는지.
	/** @private @type { object | null } */ #ambientOcclusionPasses; // 모서리 어둠의 세 패스. ({ occlusionPass, blurPass, upsamplePass }, 처음 셀 때 짓는다)
	/** @private @type { object | null } */ #lightAmbientOcclusionPasses; // 가벼운 방식의 세 패스. ({ occlusionPass, blurPass, upsamplePass }, 처음 셀 때 짓는다)
	/** @private @type { FullscreenPass | null } */ #lightCapsuleOcclusionUpsamplePass; // 가벼운 키우기에 캡슐 가림을 곱한 패스. (처음 쓸 때 짓는다)
	/** @private @type { object | null } */ #ambientOcclusionTarget; // 모서리 어둠 판. ({ occlusionTexture, blurTexture, resultTexture 와 그 프레임버퍼, width, height, cellWidth, cellHeight })
	/** @private @type { ScreenOutline | null } */ #ambientOcclusionPrepass; // 바깥선이 없는 장면의 노멀과 깊이 미리 그리기. (선은 긋지 않는다)
	/** @private @type { object } */ #capsuleOcclusion; // 캐릭터 캡슐 가림 설정. ({ capsules: [{ start, end, radius }], strength, maximumDistance }, 캡슐이 없으면 꺼짐)
	/** @private @type { FullscreenPass | null } */ #capsuleOcclusionUpsamplePass; // 키우기에 캡슐 가림을 곱한 패스. (GTAO 와 캡슐을 함께 켠 프레임, 처음 셀 때 짓는다)
	/** @private @type { FullscreenPass | null } */ #capsuleOcclusionPass; // 캡슐 가림만 쓰는 패스. (GTAO 를 끄고 캡슐만 켠 프레임, 처음 셀 때 짓는다)
	/** @private @type { object } */ #depthRim; // 깊이 림 설정. ({ isEnabled, width, threshold, color, strength, lightDirectionAmount, lightDirection })
	/** @private @type { FullscreenPass | null } */ #depthRimPass; // 깊이 림 패스. (처음 그릴 때 짓는다)
	/** @private @type { Uint8Array | null } */ #depthRimStrengthTable; // 선 번호마다의 깊이 림 세기. (0 ~ 255, 처음 줄 때 짓는다)
	/** @private @type { number } */ #depthRimStrengthCount; // 세기가 1 이 아닌 번호 수. (0 이면 표를 읽지 않는다)
	/** @private @type { boolean } */ #isDepthRimStrengthDirty; // 표가 바뀌어 올릴지 견줘 볼 때.
	/** @private @type { Uint32Array | null } */ #uploadedDepthRimStrengthWords; // 텍스처에 올린 표.
	/** @private @type { WebGLTexture | null } */ #depthRimStrengthTexture; // 표의 텍스처. (R8, 128 x 128)
	/** @private @type { boolean | null } */ #qualityDepthRim; // 품질 단계가 깊이 림을 그리게 하는지. (아직 걸지 않았으면 null)
	/** @private @type { boolean } */ #isDepthRimDrawn; // 이번 프레임에 깊이 림을 그렸는지. (begin 이 끈다)
	/** @private @type { boolean } */ #isDepthRimTargetReported; // 깊이 림의 판이 없는 것을 알렸는지.
	/** @private @type { object } */ #screenReflection; // 화면 공간 반사 설정. ({ isEnabled, resolutionScale, maximumSteps, thickness, maximumDistance, quantizeSteps, edgeFade, maximumRoughness })
	/** @private @type { ScreenReflectionEffect | null } */ #screenReflectionEffect; // 화면 공간 반사의 패스와 판과 선 번호마다의 반사 표. (처음 쓸 때 짓는다)
	/** @private @type { boolean | null } */ #qualityScreenReflection; // 품질 단계가 화면 공간 반사를 그리게 하는지. (아직 걸지 않았으면 null)
	/** @private @type { boolean } */ #isScreenReflectionDrawn; // 이번 프레임에 화면 공간 반사를 그렸는지. (begin 이 끈다)
	/** @private @type { boolean } */ #isScreenReflectionTargetReported; // 화면 공간 반사의 판이 없는 것을 알렸는지.
	/** @private @type { object } */ #subsurfaceScattering = readSubsurfaceScatteringSettings(null); // 표면 아래 흐림 설정. ({ isEnabled, scatterWidth, falloffColor, strengthColor })
	/** @private @type { SubsurfaceScatteringPass | null } */ #subsurfaceScatteringPass = null; // 표면 아래 흐림의 판과 패스. (처음 쓸 때 짓는다)
	/** @private @type { boolean | null } */ #qualityAmbientOcclusion; // 품질 단계가 건 모서리 어둠 켬. (품질 항목 ambientOcclusion 을 따르는 동안 캡슐 가림도 이 값을 따른다, 아직 걸지 않았으면 null)
	/** @private @type { string } */ #colorSpace; // 색 공간. (ColorSpace, 생성 때 정함, 톤매핑 뒤 화면 색의 곡선, gamma 는 pow 1 / 2.2, linear 는 sRGB 표준 곡선)
	/** @private @type { Array<Function> } */ #afterPostProcessPassList; // 이번 프레임의 후처리 뒤 그리기. ((webGL2RenderingContext, output) => void, end 가 부르고 비운다)
	/** @private @type { WebGLFramebuffer | null } */ #afterPostProcessFramebuffer; // 끝 화면 판의 색과 씬 깊이를 붙인 프레임버퍼. (처음 쓸 때 짓고, 붙인 것이 바뀌면 다시 짓는다)
	/** @private @type { WebGLTexture | null } */ #afterPostProcessColorTexture; // 그 프레임버퍼에 붙인 색. (끝 화면 판의 색 텍스처)
	/** @private @type { WebGLTexture | WebGLRenderbuffer | null } */ #afterPostProcessDepthAttachment; // 그 프레임버퍼에 붙인 깊이. (씬 깊이 텍스처나 렌더버퍼, 멀티샘플이면 푼 깊이 렌더버퍼)
	/** @private @type { WebGLRenderbuffer | null } */ #afterPostProcessDepthRenderbuffer; // 멀티샘플 씬 깊이를 푸는 렌더버퍼. (깊이 텍스처 없이 멀티샘플일 때만)
	/** @private @type { Array<number> } */ #afterPostProcessDepthFormat; // 푼 깊이 렌더버퍼의 [너비, 높이, 내부 포맷].
	/** @private @type { FullscreenPass | null } */ #afterPostProcessCopyPass; // FXAA 를 끈 때 끝 화면 판을 출력에 옮기는 패스. (처음 쓸 때 짓는다)
	/** @private @type { object } */ #afterPostProcessOutput; // 후처리 뒤 그리기에 넘기는 출력. ({ outputFramebuffer, outputViewport }, ToonView3D 의 출력과 같은 꼴, 다시 쓴다)
	/** @private @type { boolean } */ #isAlphaOutputEnabled; // 장면의 알파를 끝까지 나르는지. (기본 false, 알파 1 로 마무리)
	/** @private @type { number } */ #backgroundAlpha; // 알파를 나를 때 begin 이 비우는 바탕의 알파. (0 ~ 1)
	/** @private @type { FullscreenPass | null } */ #fxaaAlphaPass; // 알파를 나르는 FXAA 패스. (처음 쓸 때 짓는다)
	/** @private @type { FullscreenPass | null } */ #afterPostProcessCopyAlphaPass; // 알파를 나르는 옮기기 패스. (처음 쓸 때 짓는다)
	/** @private @type { Map<string, FullscreenPass> } */ #compositePassTable; // 기본(aces, 색 표 없음) 밖의 합성 프로그램. (정의 묶음 이름 → 패스, 처음 쓸 때 짓는다)
	/** @private @type { string } */ #toneMapping; // 톤매핑 곡선. (ToneMapping)
	/** @private @type { number } */ #whitePoint; // hable, reinhard 의 흰 점. (노출을 곱한 선형 값)
	/** @private @type { WebGLTexture | null } */ #colorLookupTexture; // 색 표 3D 텍스처. (null 이면 없음)
	/** @private @type { number } */ #colorLookupStrength; // 색 표 섞는 세기. (0 ~ 1)
	/** @private @type { Array<number> } */ #colorLookupScale; // 색 표 입력 범위를 0 ~ 1 로 옮기는 곱. (1 / (위 끝 - 아래 끝))
	/** @private @type { Array<number> } */ #colorLookupOffset; // 색 표 입력 범위를 0 ~ 1 로 옮기는 더함. (-아래 끝 / (위 끝 - 아래 끝))
	/** @private @type { object } */ #glare; // 글레어 설정. ({ isEnabled, streakCount, passCount, attenuation, strength, rotation })
	/** @private @type { object | null } */ #glarePasses; // 글레어의 세 패스. ({ extractPass, streakPass, addPass }, 처음 그릴 때 짓는다)
	/** @private @type { object | null } */ #glareTarget; // 글레어 판. ({ sourceRenderTarget, workRenderTargetList, sumRenderTarget, width, height, useFloatColor }, 1/4 해상도)
	/** @private @type { Set<string> } */ #qualityFollowingItemSet; // 품질 단계를 따르는 항목. (QualityItem, 처음은 QUALITY_FOLLOWING_ITEM_LIST 모두)
	/** @private @type { number } */ #appliedQualityChangeSerial; // 마지막으로 건 품질 설정 바뀜 차례 번호. (-1 이면 다음 begin 에서 다시 건다)
	/** @private @type { number } */ #bloomResolutionScale; // 블룸 시작 해상도 배율. (0.25 ~ 1, 기본 0.5)
	/** @private @type { number } */ #bloomMaximumIterationCount; // 블룸 반복 수 상한. (0 이면 제한 없음)
	/** @private @type { number } */ #bloomIterationCount; // 기본 블룸의 흐림 쌍 반복 수. (상한을 걸기 전 값)
	/** @private @type { number } */ #bloomLevelCount; // setBloomLevels 로 받은 다단 블룸 단 수. (상한을 걸기 전 값, 0 이면 기본 블룸)
	/** @private @type { boolean } */ #isMultisampleDiscardedAfterResolve; // 씬 판을 푼 뒤 멀티샘플 판을 버리는지. (기본 false)
	/** @private @type { Array<Function> } */ #beforePostProcessPassList; // 이번 프레임의 후처리 앞 그리기. ((webGL2RenderingContext, output) => void, end 가 부르고 비운다)
	/** @private @type { object } */ #beforePostProcessOutput; // 후처리 앞 그리기에 넘기는 출력. ({ outputFramebuffer, outputViewport }, 다시 쓴다)

	//==============================================================================
	// 생성. (화면 픽셀 크기, 옵션 { sampleCount = 0, useFloatColor = true, depthBits = 16, useDepthTexture = false, useStencil = false })
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 툰 렌더러와 같은 컨텍스트.
	 * @param { number } width - 출력 너비. (픽셀)
	 * @param { number } height - 출력 높이. (픽셀)
	 * @param { object | null } [options] - { sampleCount (기본 0, 0 이 아니면 품질 항목 postProcessMsaaSampleCount 를 따르지 않는다), useFloatColor (기본 true, false 면 품질 항목 hdr 을 따르지 않는다), depthBits (16 이나 24), useDepthTexture (기본 false), useStencil (기본 false, 켜면 깊이 24 비트와 스텐실 8 비트), colorSpace (ColorSpace, 기본은 엔진의 색 공간, ToonRenderer 와 같은 값) }
	 */
	constructor(webGL2RenderingContext, width, height, options = null) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#colorSpace = options !== null && options.colorSpace !== undefined ? readColorSpace(options.colorSpace) : readEngineColorSpace();
		webGL2RenderingContext.getExtension("EXT_color_buffer_float");
		webGL2RenderingContext.getExtension("EXT_color_buffer_half_float");
		// 품질 따름. (생성 옵션으로 표본 수를 0 아닌 값으로 주거나 useFloatColor 를 false 로 주면 그 항목은 따르지 않는다)
		const qualityFollowingItemSet = new System.Set(QUALITY_FOLLOWING_ITEM_LIST);
		const requestedSampleCount = options !== null && options.sampleCount ? options.sampleCount : 0;
		if (requestedSampleCount !== 0) {
			qualityFollowingItemSet.delete(QualityItem.postProcessMsaaSampleCount);
		}
		if (options !== null && options.useFloatColor === false) {
			qualityFollowingItemSet.delete(QualityItem.hdr);
		}
		this.#qualityFollowingItemSet = qualityFollowingItemSet;
		this.#appliedQualityChangeSerial = -1;
		const qualitySettings = readEngineQualitySettings();
		let isFloatColorRequested = options === null || options.useFloatColor !== false;
		this.#requestedSampleCount = requestedSampleCount;
		if (qualitySettings !== null) {
			if (qualityFollowingItemSet.has(QualityItem.hdr)) {
				isFloatColorRequested = qualitySettings.getValue(QualityItem.hdr) === true;
			}
			if (qualityFollowingItemSet.has(QualityItem.postProcessMsaaSampleCount)) {
				this.#requestedSampleCount = qualitySettings.getValue(QualityItem.postProcessMsaaSampleCount);
			}
		}
		this.#useFloatColor = isFloatColorRequested && PostProcessStack.isFloatColorSupported(webGL2RenderingContext);
		this.#isMultisampleDiscardedAfterResolve = false;
		this.#depthBits = options !== null && options.depthBits === 24 ? 24 : 16;
		this.#useDepthTexture = options !== null && options.useDepthTexture === true;
		this.#useStencil = options !== null && options.useStencil === true;
		this.#outerStencilState = null;
		this.#outputWidth = System.Math.max(1, width);
		this.#outputHeight = System.Math.max(1, height);
		this.#resolutionScale = 1;
		this.#sceneRenderTarget = this.createSceneRenderTarget();
		this.#bloomEffect = new BloomEffect(webGL2RenderingContext);
		this.#bloomEffect.resize(System.Math.max(1, width), System.Math.max(1, height));
		this.#bloomEffect.setThreshold(0.9, 1.6);
		this.#multiLevelBloomEffect = null;
		this.#compositePass = new FullscreenPass(webGL2RenderingContext, addColorSpaceDefine(COMPOSITE_FRAGMENT_SHADER, this.#colorSpace));
		this.#exposure = 1;
		this.#bloomStrength = 0.6;
		this.#isBloomEnabled = true;
		this.#bloomThresholdStart = 0.9;
		this.#bloomThresholdEnd = 1.6;
		this.#bloomThreshold = 1;
		this.#bloomKnee = 0.25;
		this.#brightness = 1;
		this.#litArea = null;
		this.#saturation = 1;
		this.#contrast = 1;
		this.#toneColor = [1, 1, 1];
		this.#toneAmount = 0;
		this.#hazeColor = [0, 0, 0];
		this.#hazeAmount = 0;
		this.#vignetteStrength = 0;
		this.#isFxaaEnabled = false;
		this.#sharpenStrength = 0;
		this.#fxaaPass = null;
		this.#finishRenderTarget = null;
		this.#ambientOcclusion = { isEnabled: false, intensity: 0.5, radius: 0.5, resolutionScale: 0.5, directLightingStrength: 0 };
		this.#ambientOcclusionMethod = AmbientOcclusionMethod.standard;
		this.#ambientOcclusionColor = [0, 0, 0];
		this.#isAmbientOcclusionMultiBounce = false;
		this.#ambientOcclusionPasses = null;
		this.#lightAmbientOcclusionPasses = null;
		this.#lightCapsuleOcclusionUpsamplePass = null;
		this.#ambientOcclusionTarget = null;
		this.#ambientOcclusionPrepass = null;
		this.#capsuleOcclusion = { capsules: [], strength: 1, maximumDistance: null };
		this.#capsuleOcclusionUpsamplePass = null;
		this.#capsuleOcclusionPass = null;
		this.#qualityAmbientOcclusion = null;
		this.#depthRim = readDepthRimSettings(null);
		this.#depthRimPass = null;
		this.#depthRimStrengthTable = null;
		this.#depthRimStrengthCount = 0;
		this.#isDepthRimStrengthDirty = false;
		this.#uploadedDepthRimStrengthWords = null;
		this.#depthRimStrengthTexture = null;
		this.#qualityDepthRim = null;
		this.#isDepthRimDrawn = false;
		this.#isDepthRimTargetReported = false;
		this.#screenReflection = readScreenReflectionSettings(null);
		this.#screenReflectionEffect = null;
		this.#qualityScreenReflection = null;
		this.#isScreenReflectionDrawn = false;
		this.#isScreenReflectionTargetReported = false;
		this.#afterPostProcessPassList = [];
		this.#afterPostProcessFramebuffer = null;
		this.#afterPostProcessColorTexture = null;
		this.#afterPostProcessDepthAttachment = null;
		this.#afterPostProcessDepthRenderbuffer = null;
		this.#afterPostProcessDepthFormat = [0, 0, 0];
		this.#afterPostProcessCopyPass = null;
		this.#isAlphaOutputEnabled = false;
		this.#backgroundAlpha = 0;
		this.#fxaaAlphaPass = null;
		this.#afterPostProcessCopyAlphaPass = null;
		this.#afterPostProcessOutput = { outputFramebuffer: null, outputViewport: [0, 0, 0, 0] };
		this.#compositePassTable = new System.Map();
		this.#toneMapping = ToneMapping.aces;
		this.#whitePoint = 0;
		this.#colorLookupTexture = null;
		this.#colorLookupStrength = 1;
		this.#colorLookupScale = [1, 1, 1];
		this.#colorLookupOffset = [0, 0, 0];
		this.#glare = readGlareSettings(null);
		this.#glarePasses = null;
		this.#glareTarget = null;
		this.#bloomResolutionScale = BLOOM_RESOLUTION_SCALE_DEFAULT;
		this.#bloomMaximumIterationCount = 0;
		this.#bloomIterationCount = this.#bloomEffect.getIterationCount();
		this.#bloomLevelCount = 0;
		this.#beforePostProcessPassList = [];
		this.#beforePostProcessOutput = { outputFramebuffer: null, outputViewport: [0, 0, 0, 0] };
		if (qualitySettings !== null) {
			this.#appliedQualityChangeSerial = qualitySettings.getChangeSerial();
			this.applyQualitySettings(qualitySettings);
		}
	}

	//==============================================================================
	// 실수 컬러 판을 그릴 수 있는지. (EXT_color_buffer_float 나 EXT_color_buffer_half_float 가 있고, 1 x 1 RGBA16F 를 붙인 프레임버퍼가 완성되는지)
	//==============================================================================
	/**
	 * @static
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 알아볼 컨텍스트.
	 * @returns { boolean } RGBA16F 판에 그릴 수 있으면 true.
	 * @example <caption>기기에 맞춰 HDR 길과 LDR 길 고르기</caption>
	 * import { ToonRenderer, PostProcessStack } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const isHdr = PostProcessStack.isFloatColorSupported(webGL2RenderingContext);
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 640, 360, { useFloatColor: isHdr });
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(isHdr);
	 */
	static isFloatColorSupported(webGL2RenderingContext) {
		const floatExtension = webGL2RenderingContext.getExtension("EXT_color_buffer_float");
		const halfFloatExtension = webGL2RenderingContext.getExtension("EXT_color_buffer_half_float");
		if (floatExtension === null && halfFloatExtension === null) {
			return false;
		}
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D);
		const testTexture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, testTexture);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA16F, 1, 1, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.HALF_FLOAT, null);
		const testFramebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, testFramebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, testTexture, 0);
		const isComplete = webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER) === webGL2RenderingContext.FRAMEBUFFER_COMPLETE;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, previousTexture);
		webGL2RenderingContext.deleteFramebuffer(testFramebuffer);
		webGL2RenderingContext.deleteTexture(testTexture);
		return isComplete;
	}

	//==============================================================================
	// 씬 렌더 타겟 짓기. (출력 크기 x 해상도 배율, 지금 옵션으로)
	//==============================================================================
	/**
	 * @returns { RenderTarget } 새로 지은 씬 렌더 타겟.
	 */
	createSceneRenderTarget() {
		const sceneWidth = this.readSceneWidth();
		const sceneHeight = this.readSceneHeight();
		const options = { colorAttachmentCount: 1, useFloatColor: this.#useFloatColor, useDepthTexture: this.#useDepthTexture, sampleCount: this.#requestedSampleCount, depthBits: this.#depthBits, useStencil: this.#useStencil };
		const sceneRenderTarget = new RenderTarget(this.#webGL2RenderingContext, sceneWidth, sceneHeight, true, options);
		if (this.#isMultisampleDiscardedAfterResolve) {
			sceneRenderTarget.setMultisampleDiscardedAfterResolve(true);
		}
		return sceneRenderTarget;
	}

	//==============================================================================
	// 씬 판의 너비. (출력 너비 x 해상도 배율, 1 이상)
	//==============================================================================
	/**
	 * @returns { number } 씬 판의 너비. (픽셀)
	 */
	readSceneWidth() {
		return System.Math.max(1, System.Math.round(this.#outputWidth * this.#resolutionScale));
	}

	//==============================================================================
	// 씬 판의 높이. (출력 높이 x 해상도 배율, 1 이상)
	//==============================================================================
	/**
	 * @returns { number } 씬 판의 높이. (픽셀)
	 */
	readSceneHeight() {
		return System.Math.max(1, System.Math.round(this.#outputHeight * this.#resolutionScale));
	}

	//==============================================================================
	// 크기 바꾸기. (출력 크기, 씬 판은 해상도 배율을 곱함, 같으면 그대로)
	//==============================================================================
	/**
	 * @param { number } width - 출력 너비. (픽셀)
	 * @param { number } height - 출력 높이. (픽셀)
	 * @example <caption>캔버스 크기가 바뀔 때 맞추기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height);
	 * canvas.width = 1280;
	 * canvas.height = 720;
	 * postProcess.resize(canvas.width, canvas.height);
	 */
	resize(width, height) {
		this.#outputWidth = System.Math.max(1, width);
		this.#outputHeight = System.Math.max(1, height);
		const sceneRenderTarget = this.#sceneRenderTarget;
		const sceneWidth = this.readSceneWidth();
		const sceneHeight = this.readSceneHeight();
		if (sceneRenderTarget.getWidth() === sceneWidth && sceneRenderTarget.getHeight() === sceneHeight) {
			return;
		}
		sceneRenderTarget.resize(sceneWidth, sceneHeight);
		this.#bloomEffect.resize(sceneWidth, sceneHeight);
		const multiLevelBloomEffect = this.#multiLevelBloomEffect;
		if (multiLevelBloomEffect !== null) {
			multiLevelBloomEffect.resize(sceneWidth, sceneHeight);
		}
	}

	//==============================================================================
	// 해상도 배율 설정. (씬 판 = 출력 크기 x 배율, 0.05 ~ 4, 기본 1)
	// - 품질 항목 renderScale 은 여기에 곱하지 않는다. renderScale 은 카메라 그림 판 하나에 한 번만 걸리고(유니티 URP 와 같다), ToonView3D 안에서 쓰면
	//   뷰가 이미 renderScale 로 줄인 판(screenRect, output)에 이 후처리를 맞추므로 다시 곱하면 두 번 준다. 이 배율은 게임이 후처리에만 따로 고르는 값이다.
	//==============================================================================
	/**
	 * @param { number } resolutionScale - 씬 판의 배율. (0.05 ~ 4)
	 * @example <caption>폰에서 3D 만 반 해상도로</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 1080, 1920);
	 * postProcess.setResolutionScale(0.5);
	 * const resolutionScale = postProcess.getResolutionScale();
	 * const sceneWidth = postProcess.getSceneRenderTarget().getWidth();
	 */
	setResolutionScale(resolutionScale) {
		this.#resolutionScale = System.Math.max(0.05, System.Math.min(4, resolutionScale));
		this.resize(this.#outputWidth, this.#outputHeight);
	}

	//==============================================================================
	// 해상도 배율 반환.
	//==============================================================================
	/**
	 * @returns { number } 씬 판의 배율.
	 */
	getResolutionScale() {
		return this.#resolutionScale;
	}

	//==============================================================================
	// 멀티샘플 표본 수 설정. (2 밑이면 없음, 바뀌면 씬 판을 다시 짓는다)
	// - 부르면 품질 항목 postProcessMsaaSampleCount 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { number } sampleCount - 멀티샘플 표본 수. (2 밑이면 멀티샘플 없음)
	 * @example <caption>설정에서 계단 줄이기를 켜고 실제 표본 수 읽기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360);
	 * postProcess.setSampleCount(4);
	 * const sampleCount = postProcess.getSampleCount();
	 * const isMultisampled = sampleCount >= 2;
	 */
	setSampleCount(sampleCount) {
		this.#qualityFollowingItemSet.delete(QualityItem.postProcessMsaaSampleCount);
		this.applySampleCount(sampleCount);
	}

	//==============================================================================
	// 멀티샘플 표본 수 걸기. (따름을 건드리지 않는다, setSampleCount 와 품질 따름이 같이 쓴다)
	//==============================================================================
	/**
	 * @param { number } sampleCount - 멀티샘플 표본 수. (2 밑이면 멀티샘플 없음)
	 * @private
	 */
	applySampleCount(sampleCount) {
		const safeSampleCount = System.Math.max(0, System.Math.floor(sampleCount));
		if (safeSampleCount === this.#requestedSampleCount) {
			return;
		}
		this.#requestedSampleCount = safeSampleCount;
		this.#sceneRenderTarget.destroy();
		this.#sceneRenderTarget = this.createSceneRenderTarget();
	}

	//==============================================================================
	// 실제로 쓰는 멀티샘플 표본 수 반환. (0 이면 없음)
	//==============================================================================
	/**
	 * @returns { number } 씬 판이 실제로 쓰는 표본 수. (기기가 받는 수로 맞춘 것, 0 이면 없음)
	 */
	getSampleCount() {
		return this.#sceneRenderTarget.getSampleCount();
	}

	//==============================================================================
	// 씬 판이 실수인지 반환. (false 면 LDR 길)
	//==============================================================================
	/**
	 * @returns { boolean } 씬 판이 실수면 true. (ToonRenderer.setHdrOutput 에 그대로 넘긴다)
	 */
	getUseFloatColor() {
		return this.#useFloatColor;
	}

	//==============================================================================
	// 씬 판에 스텐실이 있는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 생성 옵션 useStencil 을 켰으면 true.
	 * @example <caption>스텐실을 쓰는 장면의 후처리</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 320, 180, { useStencil: true });
	 * if (!postProcess.getUseStencil()) {
	 * 	throw new Error("stencil is missing");
	 * }
	 */
	getUseStencil() {
		return this.#useStencil;
	}

	//==============================================================================
	// 색 공간 반환. (생성 때 정한 값, 톤매핑 뒤 화면 색을 내는 곡선을 가른다)
	//==============================================================================
	/**
	 * @returns { string } ColorSpace.gamma 나 ColorSpace.linear.
	 * @example <caption>렌더러와 같은 색 공간으로 지은 후처리</caption>
	 * import { ToonRenderer, PostProcessStack, ColorSpace } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext, { colorSpace: ColorSpace.linear });
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 320, 180, { colorSpace: renderer.getColorSpace() });
	 * if (postProcess.getColorSpace() !== ColorSpace.linear) {
	 * 	throw new Error("color space is not linear");
	 * }
	 */
	getColorSpace() {
		return this.#colorSpace;
	}

	//==============================================================================
	// 씬 그리기 시작. (씬 렌더 타겟을 묶고 바탕 색과 깊이로 비운다, HDR 길은 선형 색, LDR 길은 화면 색)
	// - 품질 단계를 따르는 항목은 여기서 건다. (바뀜 차례 번호가 달라졌을 때만, 표본 수가 바뀌면 씬 판을 다시 짓는다)
	//==============================================================================
	/**
	 * @param { Array<number> } clearColor - [r, g, b] 바탕 색. (HDR 길은 선형 색, LDR 길은 화면 색, setAlphaOutput 을 켰으면 바탕 알파를 곱해 비운다)
	 */
	begin(clearColor) {
		this.followQualitySettings();
		this.#isDepthRimDrawn = false;
		this.#isScreenReflectionDrawn = false;
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const sceneRenderTarget = this.#sceneRenderTarget;
		sceneRenderTarget.bind();
		webGL2RenderingContext.viewport(0, 0, sceneRenderTarget.getWidth(), sceneRenderTarget.getHeight());
		webGL2RenderingContext.depthMask(true);
		if (this.#isAlphaOutputEnabled) {
			const backgroundAlpha = this.#backgroundAlpha;
			webGL2RenderingContext.clearColor(clearColor[0] * backgroundAlpha, clearColor[1] * backgroundAlpha, clearColor[2] * backgroundAlpha, backgroundAlpha);
		}
		else {
			webGL2RenderingContext.clearColor(clearColor[0], clearColor[1], clearColor[2], 1);
		}
		webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
		if (this.#useStencil) {
			const outerStencilState = webGL2RenderingContext.isEnabled(webGL2RenderingContext.STENCIL_TEST) ? WebGLStateCache.attach(webGL2RenderingContext).readStencilState() : null;
			sceneRenderTarget.clearStencil();
			// 씬 판의 스텐실은 장면의 것이다. (2D 스텐실 자르기의 시험이 씬 판에 걸리지 않게 끄고 end 가 다시 켠다)
			this.#outerStencilState = outerStencilState;
			if (outerStencilState !== null) {
				webGL2RenderingContext.disable(webGL2RenderingContext.STENCIL_TEST);
			}
		}
	}

	//==============================================================================
	// 마무리. (멀티샘플이면 풂 → 블룸 → 톤매핑해 낼 프레임버퍼에, viewport 는 [x, y, 너비, 높이])
	//==============================================================================
	/**
	 * @param { WebGLFramebuffer | null } outputFramebuffer - 낼 프레임버퍼. (null 이면 화면)
	 * @param { Array<number> } viewport - [x, y, 너비, 높이] 낼 자리. (드로잉 버퍼 픽셀, 왼쪽 아래가 원점)
	 * @example <caption>왼쪽 위 원점의 사각형 안에 내기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const screenRect = { x: 40, y: 20, width: 200, height: 120 };
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, screenRect.width, screenRect.height);
	 * postProcess.begin([0.05, 0.05, 0.08]);
	 * const bottomY = webGL2RenderingContext.drawingBufferHeight - screenRect.y - screenRect.height;
	 * postProcess.end(null, [screenRect.x, bottomY, screenRect.width, screenRect.height]);
	 */
	end(outputFramebuffer, viewport) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (this.#beforePostProcessPassList.length > 0) {
			this.drawBeforePostProcess();
		}
		if (!this.#isDepthRimDrawn && this.isDepthRimEnabled()) {
			this.warnMissingDepthRimTarget();
		}
		if (!this.#isScreenReflectionDrawn && this.isScreenReflectionEnabled() && this.#screenReflectionEffect !== null && this.#screenReflectionEffect.getLineCount() > 0) {
			this.warnMissingScreenReflectionTarget();
		}
		FrameProfiler.beginGpuScopeOn(webGL2RenderingContext, "postProcess");
		const sceneRenderTarget = this.#sceneRenderTarget;
		sceneRenderTarget.resolve();
		this.restoreOuterStencil();
		const sceneTexture = sceneRenderTarget.getColorTexture(0);
		const isBloomEnabled = this.#isBloomEnabled;
		const multiLevelBloomEffect = this.#multiLevelBloomEffect;
		let bloomTexture = sceneTexture;
		if (isBloomEnabled) {
			if (multiLevelBloomEffect !== null) {
				multiLevelBloomEffect.render(sceneTexture);
				bloomTexture = multiLevelBloomEffect.getResultTexture();
			}
			else {
				this.#bloomEffect.render(sceneTexture);
				bloomTexture = this.#bloomEffect.getResultTexture();
			}
			if (this.isGlareDrawn()) {
				const bloomRenderTarget = multiLevelBloomEffect !== null ? multiLevelBloomEffect.getResultRenderTarget() : this.#bloomEffect.getPingRenderTarget();
				if (bloomRenderTarget !== null) {
					this.drawGlare(sceneTexture, bloomRenderTarget);
				}
			}
		}
		const isFxaaEnabled = this.#isFxaaEnabled;
		const isAfterPostProcessDrawn = this.#afterPostProcessPassList.length > 0;
		const isScissorTestEnabled = isAfterPostProcessDrawn && webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
		if (isAfterPostProcessDrawn) {
			// 후처리 뒤 그리기가 있으면 합성을 씬 판 크기의 끝 화면 판에 그리고, 그 위에 그린 뒤 마지막 패스(FXAA 나 옮기기)가 출력 크기로 키워 쓴다.
			// (유니티 URP 의 UberPost → AfterRenderingPostProcessing → FinalPost 차례) 가위는 출력의 것이라 판에는 걸지 않는다.
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
			const sceneWidth = sceneRenderTarget.getWidth();
			const sceneHeight = sceneRenderTarget.getHeight();
			const finishRenderTarget = this.readFinishRenderTarget(sceneWidth, sceneHeight);
			finishRenderTarget.bind();
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
		}
		else if (isFxaaEnabled) {
			// FXAA 를 켜면 합성을 출력 크기의 판에 그리고, FXAA 패스가 그 판을 읽어 출력에 쓴다.
			const finishRenderTarget = this.readFinishRenderTarget(viewport[2], viewport[3]);
			finishRenderTarget.bind();
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
		}
		else {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, outputFramebuffer);
			webGL2RenderingContext.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
		}
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		const compositePass = this.readCompositePass();
		compositePass.useProgram();
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sceneTexture);
		webGL2RenderingContext.uniform1i(compositePass.getUniformLocation("sceneTexture"), 0);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE1);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, bloomTexture);
		webGL2RenderingContext.uniform1i(compositePass.getUniformLocation("bloomTexture"), 1);
		const litArea = this.#litArea;
		const depthTexture = sceneRenderTarget.getDepthTexture();
		const isLitAreaApplied = litArea !== null && depthTexture !== null;
		// 깊이 칸. (밝힌 자리를 쓰지 않으면 읽지 않지만 빈 칸이면 드라이버가 알리므로 씬 텍스처를 묶어 둔다)
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE2);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, isLitAreaApplied ? depthTexture : sceneTexture);
		webGL2RenderingContext.uniform1i(compositePass.getUniformLocation("depthTexture"), 2);
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("bloomStrength"), isBloomEnabled ? this.#bloomStrength : 0);
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("exposure"), this.#exposure);
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("hdrInput"), this.#useFloatColor ? 1 : 0);
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("brightness"), this.#brightness);
		if (isLitAreaApplied) {
			const center = litArea.center;
			webGL2RenderingContext.uniform4f(compositePass.getUniformLocation("litCenter"), center[0], center[1], center[2], litArea.outerRadius);
			webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("litInnerRadius"), litArea.innerRadius);
			webGL2RenderingContext.uniformMatrix4fv(compositePass.getUniformLocation("inverseViewProjectionMatrix"), false, litArea.inverseViewProjectionElements);
		}
		else {
			webGL2RenderingContext.uniform4f(compositePass.getUniformLocation("litCenter"), 0, 0, 0, 0);
		}
		const toneColor = this.#toneColor;
		const hazeColor = this.#hazeColor;
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("saturation"), this.#saturation);
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("contrast"), this.#contrast);
		webGL2RenderingContext.uniform3f(compositePass.getUniformLocation("toneColor"), toneColor[0], toneColor[1], toneColor[2]);
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("toneAmount"), this.#toneAmount);
		webGL2RenderingContext.uniform3f(compositePass.getUniformLocation("hazeColor"), hazeColor[0], hazeColor[1], hazeColor[2]);
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("hazeAmount"), this.#hazeAmount);
		webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("vignetteStrength"), this.#vignetteStrength);
		const isWhitePointUsed = this.#useFloatColor && (this.#toneMapping === ToneMapping.hable || this.#toneMapping === ToneMapping.reinhard);
		if (isWhitePointUsed) {
			webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("whitePoint"), this.#whitePoint);
		}
		const isColorLookupApplied = this.isColorLookupApplied();
		if (isColorLookupApplied) {
			const colorLookupScale = this.#colorLookupScale;
			const colorLookupOffset = this.#colorLookupOffset;
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + COLOR_LOOKUP_TEXTURE_UNIT);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_3D, this.#colorLookupTexture);
			webGL2RenderingContext.uniform1i(compositePass.getUniformLocation("colorLookupTexture"), COLOR_LOOKUP_TEXTURE_UNIT);
			webGL2RenderingContext.uniform1f(compositePass.getUniformLocation("colorLookupStrength"), this.#colorLookupStrength);
			webGL2RenderingContext.uniform3f(compositePass.getUniformLocation("colorLookupScale"), colorLookupScale[0], colorLookupScale[1], colorLookupScale[2]);
			webGL2RenderingContext.uniform3f(compositePass.getUniformLocation("colorLookupOffset"), colorLookupOffset[0], colorLookupOffset[1], colorLookupOffset[2]);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		if (isAfterPostProcessDrawn || isFxaaEnabled) {
			compositePass.draw();
		}
		else {
			this.drawOutputPass(compositePass);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE2);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		if (isColorLookupApplied) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + COLOR_LOOKUP_TEXTURE_UNIT);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_3D, null);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		if (isAfterPostProcessDrawn) {
			this.drawAfterPostProcess(outputFramebuffer, viewport, isScissorTestEnabled);
		}
		else if (isFxaaEnabled) {
			const finishRenderTarget = this.#finishRenderTarget;
			const fxaaPass = this.readFxaaPass();
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, outputFramebuffer);
			webGL2RenderingContext.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
			fxaaPass.useProgram();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, finishRenderTarget.getColorTexture(0));
			webGL2RenderingContext.uniform1i(fxaaPass.getUniformLocation("sourceTexture"), 0);
			webGL2RenderingContext.uniform2f(fxaaPass.getUniformLocation("texelSize"), 1 / finishRenderTarget.getWidth(), 1 / finishRenderTarget.getHeight());
			webGL2RenderingContext.uniform1f(fxaaPass.getUniformLocation("sharpenStrength"), this.#sharpenStrength);
			this.drawOutputPass(fxaaPass);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		}
		FrameProfiler.endGpuScopeOn(webGL2RenderingContext);
	}

	//==============================================================================
	// 바깥 스텐실 시험 다시 걸기. (begin 이 끈 2D 스텐실 자르기, 켜져 있지 않았으면 아무것도 하지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	restoreOuterStencil() {
		const outerStencilState = this.#outerStencilState;
		if (outerStencilState === null) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		webGL2RenderingContext.enable(webGL2RenderingContext.STENCIL_TEST);
		WebGLStateCache.attach(webGL2RenderingContext).applyStencilState(outerStencilState);
	}

	//==============================================================================
	// FXAA 가 읽는 합성 결과 판 꺼내기. (출력 크기 RGBA8, 깊이 없음, 처음에 짓고 크기가 바뀌면 고친다)
	// - 후처리 뒤 그리기(addAfterPostProcessPass)가 있는 프레임은 씬 판 크기로 꺼내 그 위에 그린 뒤 마지막 패스가 읽는다.
	//==============================================================================
	/**
	 * @param { number } width - 출력 너비. (픽셀)
	 * @param { number } height - 출력 높이. (픽셀)
	 * @returns { RenderTarget } 합성 결과 판.
	 */
	readFinishRenderTarget(width, height) {
		const targetWidth = System.Math.max(1, System.Math.round(width));
		const targetHeight = System.Math.max(1, System.Math.round(height));
		if (this.#finishRenderTarget === null) {
			this.#finishRenderTarget = new RenderTarget(this.#webGL2RenderingContext, targetWidth, targetHeight, false, { colorAttachmentCount: 1, useFloatColor: false, sampleCount: 0 });
		}
		else if (this.#finishRenderTarget.getWidth() !== targetWidth || this.#finishRenderTarget.getHeight() !== targetHeight) {
			this.#finishRenderTarget.resize(targetWidth, targetHeight);
		}
		this.readFxaaPass();
		return this.#finishRenderTarget;
	}

	//==============================================================================
	// 출력에 쓰는 마지막 패스 그리기. (묶인 프로그램과 텍스처로, 알파를 나르면 미리 곱한 알파로 얹는다)
	// - 알파를 나르지 않으면 섞기 없이 덮어쓴다.
	// - 알파를 나르면 ONE, ONE_MINUS_SRC_ALPHA 로 섞고 섞기 함수를 앞의 것으로 돌린 뒤 섞기를 끈다. 비운 판에는 그대로 써지고, 이미 그린 것이 있는 화면에는 바탕이 비친다.
	//==============================================================================
	/**
	 * @param { FullscreenPass } pass - 그릴 패스.
	 * @private
	 */
	drawOutputPass(pass) {
		if (!this.#isAlphaOutputEnabled) {
			pass.draw();
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const blendSourceRGB = webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_SRC_RGB);
		const blendDestinationRGB = webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_DST_RGB);
		const blendSourceAlpha = webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_SRC_ALPHA);
		const blendDestinationAlpha = webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_DST_ALPHA);
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendFunc(webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
		pass.draw();
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendFuncSeparate(blendSourceRGB, blendDestinationRGB, blendSourceAlpha, blendDestinationAlpha);
	}

	//==============================================================================
	// FXAA 패스 꺼내기. (처음 부를 때 짓는다, 끝 화면 판을 읽는 마지막 패스, 알파를 나르면 그 꼴)
	//==============================================================================
	/**
	 * @returns { FullscreenPass } FXAA 패스.
	 * @private
	 */
	readFxaaPass() {
		if (this.#isAlphaOutputEnabled) {
			if (this.#fxaaAlphaPass === null) {
				this.#fxaaAlphaPass = new FullscreenPass(this.#webGL2RenderingContext, FXAA_ALPHA_FRAGMENT_SHADER);
			}
			return this.#fxaaAlphaPass;
		}
		if (this.#fxaaPass === null) {
			this.#fxaaPass = new FullscreenPass(this.#webGL2RenderingContext, FXAA_FRAGMENT_SHADER);
		}
		return this.#fxaaPass;
	}

	//==============================================================================
	// 옮기기 패스 꺼내기. (처음 부를 때 짓는다, FXAA 를 끈 후처리 뒤 그리기의 마지막 패스, 알파를 나르면 그 꼴)
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 옮기기 패스.
	 * @private
	 */
	readAfterPostProcessCopyPass() {
		if (this.#isAlphaOutputEnabled) {
			if (this.#afterPostProcessCopyAlphaPass === null) {
				this.#afterPostProcessCopyAlphaPass = new FullscreenPass(this.#webGL2RenderingContext, AFTER_POST_PROCESS_COPY_ALPHA_FRAGMENT_SHADER);
			}
			return this.#afterPostProcessCopyAlphaPass;
		}
		if (this.#afterPostProcessCopyPass === null) {
			this.#afterPostProcessCopyPass = new FullscreenPass(this.#webGL2RenderingContext, AFTER_POST_PROCESS_COPY_FRAGMENT_SHADER);
		}
		return this.#afterPostProcessCopyPass;
	}

	//==============================================================================
	// 알파 출력 설정. (장면이 덮은 몫을 끝까지 날라 바탕이 비치게 낸다, 처음은 꺼짐)
	// - 끄면(기본) 알파 1 로 출력을 덮어쓴다. 유니티 URP 의 Alpha Processing(UniversalRenderPipelineAsset.allowPostProcessAlphaOutput), 언리얼의 Alpha Output 과 같은 자리다.
	// - 켜면 begin 이 바탕을 바탕 색 x 바탕 알파와 바탕 알파로 비우고, end 가 미리 곱한 알파의 색을 낸다. 출력에는 ONE, ONE_MINUS_SRC_ALPHA 로 얹는다.
	//   투명하게 비운 판(RenderTarget.render, bakeImage, 렌더 스케일을 쓰는 ToonView3D)에는 그대로 써지고, 화면에 바로 내면 앞에 그린 2D 가 비친다.
	// - 물체가 다 덮은 화소는 끈 때와 같은 색이다. 가장자리는 덮은 색을 알파로 나눠 톤매핑과 색 보정을 하고 다시 곱해 검은 테가 없다.
	// - 블룸과 글레어, 더하기로 섞은 빛은 빈 곳에도 색을 남기지만 알파는 올리지 않는다. 얹으면 바탕에 더해지는 빛이 된다. (유니티 URP 와 같다)
	//   보통 2D 그림으로 구우면(RenderTarget.readImage) 알파보다 밝은 색을 담지 못해 그 화소의 알파가 색만큼 오른다.
	// - 색 보정, 가장자리 어둡게, 색 표는 덮은 색과 빛에만 걸린다. 빛이 없는 빈 곳은 알파도 색도 0 이다.
	// - 켜면 합성이 화소마다 색 셈을 세 번까지 하고(가장자리와 빈 곳), 합성과 FXAA 와 옮기기는 이 꼴의 프로그램을 처음 쓸 때 짓는다. (prewarm 이 이 상태를 본다)
	//==============================================================================
	/**
	 * @param { boolean } isAlphaOutputEnabled - 장면의 알파를 나르면 true.
	 * @param { number } [backgroundAlpha] - 바탕의 알파. (0 ~ 1, 기본 0 은 다 비침, 1 은 begin 의 바탕 색 그대로)
	 * @example <caption>블룸과 톤매핑을 건 3D 아이콘을 바탕이 비치게 굽기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Vector3, Matrix4, WorldNode, Sprite, RenderTarget, PostProcessStack, Camera3D, ToonRenderer, MeshBuilder, createSphereGeometry } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		const graphic = engine.getGraphic();
	 * 		const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
	 * 		const postProcess = new PostProcessStack(webGL2RenderingContext, 128, 128, { sampleCount: 4 });
	 * 		postProcess.setAlphaOutput(true);
	 * 		const renderer = new ToonRenderer(webGL2RenderingContext);
	 * 		renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * 		const builder = new MeshBuilder();
	 * 		builder.addPart(createSphereGeometry(0.8, 32, 20), Matrix4.createIdentity(), "#f0b080");
	 * 		const mesh = renderer.createMesh(builder.readArrays());
	 * 		const camera = new Camera3D();
	 * 		camera.setPerspective(0.8, 0.1, 100);
	 * 		camera.setAspectRatio(1);
	 * 		camera.lookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * 		const iconImage = RenderTarget.bakeImage(graphic, 128, 128, () => {
	 * 			const outputFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
	 * 			postProcess.begin([0, 0, 0]);
	 * 			renderer.beginFrameWithCamera(camera);
	 * 			renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * 			renderer.endFrame();
	 * 			postProcess.end(outputFramebuffer, [0, 0, 128, 128]);
	 * 		}, { depthBits: 16 });
	 * 		postProcess.destroy();
	 * 		const iconNode = new WorldNode();
	 * 		iconNode.setContentSize(Vector2.create(128, 128));
	 * 		iconNode.setLocalPosition(Vector2.create(320, 180));
	 * 		iconNode.addComponent(Sprite).setImage(iconImage);
	 * 		this.getRoot().addChild(iconNode);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setAlphaOutput(isAlphaOutputEnabled, backgroundAlpha = 0) {
		this.#isAlphaOutputEnabled = isAlphaOutputEnabled === true;
		this.#backgroundAlpha = System.Math.min(1, System.Math.max(0, backgroundAlpha));
	}

	//==============================================================================
	// 알파 출력을 켰는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 장면의 알파를 나르면 true. (기본 false)
	 */
	isAlphaOutputEnabled() {
		return this.#isAlphaOutputEnabled;
	}

	//==============================================================================
	// 알파 출력의 바탕 알파 반환.
	//==============================================================================
	/**
	 * @returns { number } 바탕의 알파. (0 ~ 1, 기본 0, 알파 출력을 켰을 때만 쓴다)
	 */
	getBackgroundAlpha() {
		return this.#backgroundAlpha;
	}

	//==============================================================================
	// 후처리 뒤 그리기 넣기. (이번 프레임 end 에서 톤매핑, 블룸, 색 보정을 마친 화면 위에 그리고, FXAA 와 출력 앞에 부른다)
	// - 유니티 URP 의 RenderPassEvent.AfterRenderingPostProcessing, HDRP 의 사용자 패스 AfterPostProcess 와 같은 자리다.
	//   차례: 씬 → (풂) → 블룸 → 합성(톤매핑, 감마, 색 보정, 가장자리) → 후처리 뒤 그리기 → FXAA(setFxaa) 나 옮기기 → 출력.
	//   FXAA 는 마지막에 걸어 여기 그린 것의 계단도 줄인다. (URP 는 FXAA 를 사용자 패스 뒤의 FinalPost 에서 건다)
	// - 쓰임: 톤매핑과 블룸을 거치지 않고 정한 색 그대로 내야 하는 3D(화면 표시, 아이콘, 표정, 선택 표시, 화면 공간 효과)를 HDR 장면 위에 그린다.
	// - 판: 합성 결과를 담은 끝 화면 판(RGBA8, 씬 판 크기 = 출력 x 해상도 배율)에 씬 깊이를 붙인 프레임버퍼를 묶고, 뷰포트를 판 전체로 둔 채 부른다.
	//   색은 화면 색(감마를 건 색)이다. ToonRenderer 로 그릴 때는 setHdrOutput(false) 로 화면 색을 내고 다시 돌린다. (ToonDrawQueue 의 afterPostProcess 는 스스로 한다)
	//   깊이는 씬을 그린 그 깊이라 깊이 시험을 켜면 장면에 가리고(ToonRenderer.beginFrame 은 스스로 켠다), 끄면 늘 위에 보인다.
	//   멀티샘플이면 씬 깊이를 단일 표본으로 풀어 붙인다. 여기 그린 것은 멀티샘플을 받지 않고 FXAA 를 켜면 그것으로 계단을 줄인다. (HDRP 의 AfterPostProcess 와 같다)
	//   깊이를 쓰면 씬 깊이 텍스처(useDepthTexture)에도 남는다. 붙인 깊이 텍스처를 이 자리의 셰이더가 읽으면 되먹임이라 GL 오류다.
	// - 콜백: (webGL2RenderingContext, output) => void. output 은 { outputFramebuffer, outputViewport } 로 지금 묶인 끝 화면 프레임버퍼와 그 뷰포트 [0, 0, 너비, 높이] 다. (ToonView3D 그리기 함수의 output 과 같은 꼴)
	//   깊이 시험과 섞기는 꺼진 채로 부른다. 다른 프레임버퍼를 묶었으면 output 의 것으로 돌려 둔다. 콜백 뒤 프레임버퍼, 뷰포트, 깊이 시험, 섞기는 후처리가 다시 건다.
	// - 이번 프레임만이다. end 가 넣은 차례로 부르고 비우므로 프레임마다 다시 넣는다. (URP 의 EnqueuePass 처럼) 넣지 않은 프레임은 화면과 비용이 그대로다.
	// - 해상도 배율이 1 이 아니면 합성과 이 자리는 씬 판 크기에서 하고 마지막 패스가 키운다. (넣지 않은 프레임은 합성이 바로 출력 크기로 키운다)
	//==============================================================================
	/**
	 * @param { Function } callback - (webGL2RenderingContext, output) => void. output 은 { outputFramebuffer, outputViewport }.
	 * @example <caption>톤매핑을 거치지 않은 색으로 장면 깊이에 가리는 표시 그리기</caption>
	 * import { ToonRenderer, PostProcessStack, MeshBuilder, createBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false });
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height, { sampleCount: 4 });
	 * postProcess.setExposure(1.4);
	 * postProcess.setFxaa(true);
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const isHdrOutput = postProcess.getUseFloatColor();
	 * const boxBuilder = new MeshBuilder();
	 * boxBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#80a0c0", { hasOutline: false });
	 * const boxMesh = renderer.createMesh(boxBuilder.readArrays());
	 * const markerBuilder = new MeshBuilder();
	 * markerBuilder.addPart(createSphereGeometry(0.2, 16, 12), Matrix4.createIdentity(), "#ffcc00", { hasOutline: false, glow: 1 });
	 * const markerMesh = renderer.createMesh(markerBuilder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(1.5, 1.2, 2.5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * renderer.setHdrOutput(isHdrOutput);
	 * postProcess.begin([0.1, 0.12, 0.16]);
	 * renderer.beginFrameWithCamera(camera);
	 * renderer.drawMesh(boxMesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 * postProcess.addAfterPostProcessPass((afterContext, output) => {
	 * 	renderer.setHdrOutput(false);
	 * 	renderer.beginFrameWithCamera(camera);
	 * 	renderer.drawMesh(markerMesh, Matrix4.createTranslation(0.4, 0.8, 0.2));
	 * 	renderer.endFrame();
	 * 	renderer.setHdrOutput(isHdrOutput);
	 * });
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 */
	addAfterPostProcessPass(callback) {
		this.#afterPostProcessPassList.push(callback);
	}

	//==============================================================================
	// 후처리 앞 그리기 넣기. (이번 프레임 end 에서 블룸과 톤매핑 앞, 씬 판에 그린다, 유니티 URP 의 BeforeRenderingPostProcessing)
	// - 콜백은 (webGL2RenderingContext, output) 을 받는다. output 은 { outputFramebuffer, outputViewport } 로 씬 판(멀티샘플이면 멀티샘플 판)과 [0, 0, 씬 판 너비, 높이]다.
	//   씬 판과 뷰포트를 묶고 부른다. 씬 깊이가 붙어 있어 장면에 가리게 그릴 수 있다. 색은 씬 판의 색(HDR 길은 선형, LDR 길은 화면 색)으로 그린다.
	// - 그린 것은 블룸, 글레어, 톤매핑, 색 보정을 같이 받는다. 넣은 차례로 부르고 end 가 비운다. (다음 프레임에는 다시 넣는다)
	// - 장면을 다 그린 뒤 end 를 다른 객체가 부르는 길(ToonDrawQueue.endPostProcess 같은 것)에서 장면에 무언가를 더 얹을 때 쓴다.
	//==============================================================================
	/**
	 * @param { Function } callback - (webGL2RenderingContext, output) => void. (output 은 { outputFramebuffer, outputViewport })
	 * @example <caption>후처리 앞에 빛나는 점을 얹어 블룸을 같이 받게</caption>
	 * import { ToonRenderer, PostProcessStack, MeshBuilder, createSphereGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height);
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.2, 16, 12), Matrix4.createIdentity(), "#fff4d0", { hasOutline: false, glow: 4 });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * postProcess.begin([0.02, 0.02, 0.04]);
	 * postProcess.addBeforePostProcessPass((passContext, output) => {
	 * 	renderer.beginFrameWithCamera(camera);
	 * 	renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * 	renderer.endFrame();
	 * });
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 * if (postProcess.getBeforePostProcessPassCount() !== 0) {
	 * 	throw new Error("before post process passes are not cleared");
	 * }
	 */
	addBeforePostProcessPass(callback) {
		this.#beforePostProcessPassList.push(callback);
	}

	//==============================================================================
	// 이번 프레임에 넣은 후처리 앞 그리기 수 반환. (end 가 부르고 0 으로 비운다)
	//==============================================================================
	/**
	 * @returns { number } 넣은 콜백 수.
	 */
	getBeforePostProcessPassCount() {
		return this.#beforePostProcessPassList.length;
	}

	//==============================================================================
	// 후처리 앞 그리기. (end 가 씬 판을 풀기 앞에 부른다, 씬 판과 뷰포트를 묶고 넣은 콜백을 차례로 부른 뒤 비운다)
	//==============================================================================
	/**
	 * @private
	 */
	drawBeforePostProcess() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const sceneRenderTarget = this.#sceneRenderTarget;
		sceneRenderTarget.bind();
		const output = this.#beforePostProcessOutput;
		const outputViewport = output.outputViewport;
		output.outputFramebuffer = sceneRenderTarget.getFramebuffer();
		outputViewport[0] = 0;
		outputViewport[1] = 0;
		outputViewport[2] = sceneRenderTarget.getWidth();
		outputViewport[3] = sceneRenderTarget.getHeight();
		const passList = this.#beforePostProcessPassList;
		try {
			for (let passIndex = 0; passIndex < passList.length; ++passIndex) {
				const callback = passList[passIndex];
				callback(webGL2RenderingContext, output);
			}
		}
		finally {
			passList.length = 0;
			output.outputFramebuffer = null;
		}
	}

	//==============================================================================
	// 이번 프레임에 넣은 후처리 뒤 그리기 수 반환. (end 가 부르고 0 으로 비운다)
	//==============================================================================
	/**
	 * @returns { number } 넣은 콜백 수.
	 */
	getAfterPostProcessPassCount() {
		return this.#afterPostProcessPassList.length;
	}

	//==============================================================================
	// 후처리 뒤 그리기와 마지막 패스. (end 가 합성을 끝 화면 판에 그린 뒤 부른다)
	// - 끝 화면 판에 씬 깊이를 붙여 묶고 넣은 콜백을 차례로 부른 뒤 비운다. 그 뒤 출력에 FXAA(켰으면)나 옮기기로 쓴다.
	//==============================================================================
	/**
	 * @param { WebGLFramebuffer | null } outputFramebuffer - 낼 프레임버퍼. (null 이면 화면)
	 * @param { Array<number> } viewport - [x, y, 너비, 높이] 낼 자리.
	 * @param { boolean } isScissorTestEnabled - end 에 들어올 때 가위가 켜져 있었는지. (출력에 다시 건다)
	 */
	drawAfterPostProcess(outputFramebuffer, viewport, isScissorTestEnabled) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const finishRenderTarget = this.#finishRenderTarget;
		const width = finishRenderTarget.getWidth();
		const height = finishRenderTarget.getHeight();
		const framebuffer = this.readAfterPostProcessFramebuffer(finishRenderTarget);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.viewport(0, 0, width, height);
		const output = this.#afterPostProcessOutput;
		const outputViewport = output.outputViewport;
		output.outputFramebuffer = framebuffer;
		outputViewport[0] = 0;
		outputViewport[1] = 0;
		outputViewport[2] = width;
		outputViewport[3] = height;
		const passList = this.#afterPostProcessPassList;
		// 씬의 스텐실이 붙은 판이라 2D 스텐실 자르기의 시험을 잠깐 끈다. (begin 과 같다)
		if (this.#outerStencilState !== null) {
			webGL2RenderingContext.disable(webGL2RenderingContext.STENCIL_TEST);
		}
		try {
			for (let passIndex = 0; passIndex < passList.length; ++passIndex) {
				const callback = passList[passIndex];
				callback(webGL2RenderingContext, output);
			}
		}
		finally {
			passList.length = 0;
			output.outputFramebuffer = null;
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, outputFramebuffer);
			webGL2RenderingContext.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
			webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
			webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
			this.restoreOuterStencil();
			if (isScissorTestEnabled) {
				webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
			}
		}
		const finishTexture = finishRenderTarget.getColorTexture(0);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		if (this.#isFxaaEnabled) {
			const fxaaPass = this.readFxaaPass();
			fxaaPass.useProgram();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, finishTexture);
			webGL2RenderingContext.uniform1i(fxaaPass.getUniformLocation("sourceTexture"), 0);
			webGL2RenderingContext.uniform2f(fxaaPass.getUniformLocation("texelSize"), 1 / width, 1 / height);
			webGL2RenderingContext.uniform1f(fxaaPass.getUniformLocation("sharpenStrength"), this.#sharpenStrength);
			this.drawOutputPass(fxaaPass);
		}
		else {
			const copyPass = this.readAfterPostProcessCopyPass();
			copyPass.useProgram();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, finishTexture);
			webGL2RenderingContext.uniform1i(copyPass.getUniformLocation("sourceTexture"), 0);
			this.drawOutputPass(copyPass);
		}
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
	}

	//==============================================================================
	// 후처리 뒤 그리기 프레임버퍼 꺼내기. (끝 화면 판의 색과 씬 깊이를 붙인 것, 붙인 것이 바뀌면 다시 짓는다)
	// - 씬 깊이: 깊이 텍스처가 있으면 그것(멀티샘플이면 end 앞의 풂이 이미 채웠다), 멀티샘플이 없으면 씬 판의 깊이 렌더버퍼를 그대로 붙인다.
	//   깊이 텍스처 없이 멀티샘플이면 같은 포맷의 단일 표본 렌더버퍼에 깊이를 푼다. (blitFramebuffer, 프레임마다)
	// - 묶인 프레임버퍼는 이 프레임버퍼로 바뀐다.
	//==============================================================================
	/**
	 * @param { RenderTarget } finishRenderTarget - 합성 결과를 담은 끝 화면 판. (씬 판 크기)
	 * @returns { WebGLFramebuffer } 색과 깊이를 붙인 프레임버퍼.
	 */
	readAfterPostProcessFramebuffer(finishRenderTarget) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const sceneRenderTarget = this.#sceneRenderTarget;
		const width = finishRenderTarget.getWidth();
		const height = finishRenderTarget.getHeight();
		const colorTexture = finishRenderTarget.getColorTexture(0);
		const depthTexture = sceneRenderTarget.getDepthTexture();
		const sampleCount = sceneRenderTarget.getSampleCount();
		let depthAttachment = depthTexture;
		let isDepthResolved = false;
		if (depthTexture === null) {
			if (sampleCount === 0) {
				depthAttachment = sceneRenderTarget.getDepthRenderbuffer();
			}
			else {
				depthAttachment = this.readAfterPostProcessDepthRenderbuffer(width, height, sceneRenderTarget.getDepthInternalFormat());
				isDepthResolved = true;
			}
		}
		const depthAttachmentPoint = this.#useStencil ? webGL2RenderingContext.DEPTH_STENCIL_ATTACHMENT : webGL2RenderingContext.DEPTH_ATTACHMENT;
		let framebuffer = this.#afterPostProcessFramebuffer;
		if (framebuffer === null || this.#afterPostProcessColorTexture !== colorTexture || this.#afterPostProcessDepthAttachment !== depthAttachment) {
			if (framebuffer !== null) {
				webGL2RenderingContext.deleteFramebuffer(framebuffer);
			}
			framebuffer = webGL2RenderingContext.createFramebuffer();
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
			webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, colorTexture, 0);
			if (depthTexture !== null) {
				webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, depthAttachmentPoint, webGL2RenderingContext.TEXTURE_2D, depthTexture, 0);
			}
			else {
				webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, depthAttachmentPoint, webGL2RenderingContext.RENDERBUFFER, depthAttachment);
			}
			this.#afterPostProcessFramebuffer = framebuffer;
			this.#afterPostProcessColorTexture = colorTexture;
			this.#afterPostProcessDepthAttachment = depthAttachment;
		}
		if (isDepthResolved) {
			const multisampleFramebuffer = sceneRenderTarget.getFramebuffer();
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, multisampleFramebuffer);
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, framebuffer);
			webGL2RenderingContext.blitFramebuffer(0, 0, width, height, 0, 0, width, height, webGL2RenderingContext.DEPTH_BUFFER_BIT | (this.#useStencil ? webGL2RenderingContext.STENCIL_BUFFER_BIT : 0), webGL2RenderingContext.NEAREST);
		}
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		return framebuffer;
	}

	//==============================================================================
	// 멀티샘플 씬 깊이를 푸는 렌더버퍼 꺼내기. (크기나 포맷이 바뀌면 다시 짓는다)
	//==============================================================================
	/**
	 * @param { number } width - 너비. (픽셀)
	 * @param { number } height - 높이. (픽셀)
	 * @param { number } internalFormat - 깊이 포맷. (씬 판의 멀티샘플 깊이와 같은 DEPTH_COMPONENT16, DEPTH_COMPONENT24, DEPTH24_STENCIL8)
	 * @returns { WebGLRenderbuffer } 깊이 렌더버퍼.
	 */
	readAfterPostProcessDepthRenderbuffer(width, height, internalFormat) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const depthFormat = this.#afterPostProcessDepthFormat;
		let depthRenderbuffer = this.#afterPostProcessDepthRenderbuffer;
		if (depthRenderbuffer !== null && depthFormat[0] === width && depthFormat[1] === height && depthFormat[2] === internalFormat) {
			return depthRenderbuffer;
		}
		if (depthRenderbuffer !== null) {
			webGL2RenderingContext.deleteRenderbuffer(depthRenderbuffer);
		}
		depthRenderbuffer = webGL2RenderingContext.createRenderbuffer();
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, depthRenderbuffer);
		webGL2RenderingContext.renderbufferStorage(webGL2RenderingContext.RENDERBUFFER, internalFormat, width, height);
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, null);
		depthFormat[0] = width;
		depthFormat[1] = height;
		depthFormat[2] = internalFormat;
		this.#afterPostProcessDepthRenderbuffer = depthRenderbuffer;
		return depthRenderbuffer;
	}

	//==============================================================================
	// 노출 설정. (톤매핑 전에 곱한다, 1 이 기본)
	//==============================================================================
	/**
	 * @param { number } exposure - 노출 배. (0 이상, 1 이 기본)
	 */
	setExposure(exposure) {
		this.#exposure = System.Math.max(0, exposure);
	}

	//==============================================================================
	// 블룸 설정. (켜기, 세기, 밝은 곳을 뽑는 문턱의 시작과 끝, 문턱은 기본 9 탭 블룸에만 쓴다)
	//==============================================================================
	/**
	 * @param { boolean } isBloomEnabled - 블룸을 켤지.
	 * @param { number } bloomStrength - 블룸 세기. (씬 색에 더하는 배, 기본 0.6)
	 * @param { number } thresholdStart - 밝은 곳을 뽑기 시작하는 선형 밝기. (기본 0.9)
	 * @param { number } thresholdEnd - 다 뽑는 선형 밝기. (기본 1.6)
	 * @example <caption>빛나는 것만 은은하게 번지게</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360);
	 * postProcess.setExposure(1.1);
	 * postProcess.setBloom(true, 0.5, 1.2, 2.5);
	 * postProcess.setBloomFloatColor(true);
	 */
	setBloom(isBloomEnabled, bloomStrength, thresholdStart, thresholdEnd) {
		this.#isBloomEnabled = isBloomEnabled;
		this.#bloomStrength = System.Math.max(0, bloomStrength);
		this.#bloomThresholdStart = thresholdStart;
		this.#bloomThresholdEnd = thresholdEnd;
		this.#bloomEffect.setThreshold(thresholdStart, thresholdEnd);
	}

	//==============================================================================
	// 블룸 단 수 설정. (0 이면 기본 9 탭 블룸, 1 이상이면 그 단 수의 다단 블룸, 문턱과 무릎은 다단 블룸의 선형 밝기)
	// - 다단 블룸 판은 씬 판과 같은 정밀도다. (HDR 길은 RGBA16F)
	//==============================================================================
	/**
	 * @param { number } levelCount - 단 수. (0 이면 기본 9 탭 블룸으로 돌린다)
	 * @param { number } threshold - 다단 블룸의 문턱. (선형 밝기)
	 * @param { number } knee - 문턱 둘레를 부드럽게 넘기는 폭. (선형 밝기)
	 * @example <caption>넓게 번지는 다단 블룸으로 바꿨다 되돌리기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360);
	 * postProcess.setBloomLevels(6, 1, 0.3);
	 * const levelCount = postProcess.getBloomLevelCount();
	 * postProcess.setBloomLevels(0, 1, 0.3);
	 */
	setBloomLevels(levelCount, threshold, knee) {
		this.#bloomThreshold = System.Math.max(0, threshold);
		this.#bloomKnee = System.Math.max(0, knee);
		const safeLevelCount = System.Math.max(0, System.Math.floor(levelCount));
		this.#bloomLevelCount = safeLevelCount;
		let multiLevelBloomEffect = this.#multiLevelBloomEffect;
		if (safeLevelCount === 0) {
			if (multiLevelBloomEffect !== null) {
				multiLevelBloomEffect.destroy();
				this.#multiLevelBloomEffect = null;
			}
			return;
		}
		const effectiveLevelCount = this.readBloomIterationCount(safeLevelCount);
		if (multiLevelBloomEffect === null) {
			multiLevelBloomEffect = new MultiLevelBloomEffect(this.#webGL2RenderingContext, effectiveLevelCount, this.#useFloatColor);
			multiLevelBloomEffect.setResolutionScale(this.#bloomResolutionScale);
			multiLevelBloomEffect.resize(this.readSceneWidth(), this.readSceneHeight());
			this.#multiLevelBloomEffect = multiLevelBloomEffect;
		}
		multiLevelBloomEffect.setLevelCount(effectiveLevelCount);
		multiLevelBloomEffect.setThreshold(this.#bloomThreshold, this.#bloomKnee);
	}

	//==============================================================================
	// 블룸 단 수 반환. (0 이면 기본 9 탭 블룸, 반복 수 상한을 걸었으면 건 뒤의 단 수)
	//==============================================================================
	/**
	 * @returns { number } 다단 블룸의 단 수. (0 이면 기본 9 탭 블룸)
	 */
	getBloomLevelCount() {
		const multiLevelBloomEffect = this.#multiLevelBloomEffect;
		return multiLevelBloomEffect !== null ? multiLevelBloomEffect.getLevelCount() : 0;
	}

	//==============================================================================
	// 기본 9 탭 블룸의 주고받는 판을 실수로. (true 면 RGBA16F, 기본 false 는 RGBA8, 씬 판이 실수가 아니면 무시)
	// - 부르면 품질 항목 bloomHighPrecision 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { boolean } isFloatColor - true 면 RGBA16F, false 면 RGBA8.
	 */
	setBloomFloatColor(isFloatColor) {
		this.#qualityFollowingItemSet.delete(QualityItem.bloomHighPrecision);
		this.#bloomEffect.setUseFloatColor(isFloatColor === true && this.#useFloatColor);
	}

	//==============================================================================
	// 기본 9 탭 블룸의 주고받는 판이 실수인지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } RGBA16F 면 true.
	 */
	getBloomFloatColor() {
		return this.#bloomEffect.getUseFloatColor();
	}

	//==============================================================================
	// 블룸 시작 해상도 배율 설정. (블룸 판 = 씬 판 x 배율, 0.25 ~ 1, 기본 0.5, 유니티 URP Bloom 의 Downscale 반과 사분의 일)
	// - 기본 블룸은 주고받는 판, 다단 블룸은 첫 단의 크기다. 사분의 일이면 블룸 판 화소가 1/4 로 줄어 값이 준다. (번짐은 넓어진다)
	// - 부르면 품질 항목 bloomResolutionScale 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { number } resolutionScale - 씬 판에 대한 블룸 시작 배율. (0.25 ~ 1)
	 * @example <caption>폰에서 블룸을 사분의 일 해상도로</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 1280, 720);
	 * postProcess.setBloomResolutionScale(0.25);
	 * if (postProcess.getBloomResolutionScale() !== 0.25) {
	 * 	throw new Error("bloom resolution scale is not 0.25");
	 * }
	 */
	setBloomResolutionScale(resolutionScale) {
		this.#qualityFollowingItemSet.delete(QualityItem.bloomResolutionScale);
		this.applyBloomResolutionScale(resolutionScale);
	}

	//==============================================================================
	// 블룸 시작 해상도 배율 걸기. (따름을 건드리지 않는다)
	//==============================================================================
	/**
	 * @param { number } resolutionScale - 씬 판에 대한 블룸 시작 배율. (0.25 ~ 1)
	 * @private
	 */
	applyBloomResolutionScale(resolutionScale) {
		const safeResolutionScale = System.Math.max(BLOOM_RESOLUTION_SCALE_MINIMUM, System.Math.min(BLOOM_RESOLUTION_SCALE_MAXIMUM, resolutionScale));
		this.#bloomResolutionScale = safeResolutionScale;
		this.#bloomEffect.setResolutionScale(safeResolutionScale);
		const multiLevelBloomEffect = this.#multiLevelBloomEffect;
		if (multiLevelBloomEffect !== null) {
			multiLevelBloomEffect.setResolutionScale(safeResolutionScale);
		}
	}

	//==============================================================================
	// 블룸 시작 해상도 배율 반환.
	//==============================================================================
	/**
	 * @returns { number } 씬 판에 대한 블룸 시작 배율. (0.25 ~ 1)
	 */
	getBloomResolutionScale() {
		return this.#bloomResolutionScale;
	}

	//==============================================================================
	// 블룸 반복 수 상한 설정. (0 이면 제한 없음, 기본 0, 유니티 URP Bloom 의 Max Iterations)
	// - 기본 블룸은 가로, 세로 흐림 한 쌍의 반복 수(지금 2)를, 다단 블룸은 단 수(setBloomLevels)를 이 값 밑으로 줄인다. 줄이면 패스가 줄고 번짐이 좁아진다.
	// - 부르면 품질 항목 bloomMaximumIterationCount 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { number } maximumIterationCount - 반복 수 상한. (0 이면 제한 없음, 0 ~ 16 정수)
	 * @example <caption>다단 블룸을 세 단까지만</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 1280, 720);
	 * postProcess.setBloomLevels(6, 1, 0.25);
	 * postProcess.setBloomMaximumIterationCount(3);
	 * if (postProcess.getBloomLevelCount() !== 3) {
	 * 	throw new Error("bloom level count is not 3");
	 * }
	 */
	setBloomMaximumIterationCount(maximumIterationCount) {
		this.#qualityFollowingItemSet.delete(QualityItem.bloomMaximumIterationCount);
		this.applyBloomMaximumIterationCount(maximumIterationCount);
	}

	//==============================================================================
	// 블룸 반복 수 상한 걸기. (따름을 건드리지 않는다)
	//==============================================================================
	/**
	 * @param { number } maximumIterationCount - 반복 수 상한. (0 이면 제한 없음)
	 * @private
	 */
	applyBloomMaximumIterationCount(maximumIterationCount) {
		this.#bloomMaximumIterationCount = System.Math.max(0, System.Math.min(BLOOM_MAXIMUM_ITERATION_COUNT_LIMIT, System.Math.floor(maximumIterationCount)));
		this.#bloomEffect.setIterationCount(this.readBloomIterationCount(this.#bloomIterationCount));
		const multiLevelBloomEffect = this.#multiLevelBloomEffect;
		if (multiLevelBloomEffect !== null) {
			multiLevelBloomEffect.setLevelCount(this.readBloomIterationCount(this.#bloomLevelCount));
		}
	}

	//==============================================================================
	// 블룸 반복 수 상한 반환.
	//==============================================================================
	/**
	 * @returns { number } 반복 수 상한. (0 이면 제한 없음)
	 */
	getBloomMaximumIterationCount() {
		return this.#bloomMaximumIterationCount;
	}

	//==============================================================================
	// 상한을 건 반복 수. (상한 0 이면 그대로)
	//==============================================================================
	/**
	 * @param { number } iterationCount - 상한을 걸기 전 반복 수.
	 * @returns { number } 상한을 건 반복 수.
	 * @private
	 */
	readBloomIterationCount(iterationCount) {
		const maximumIterationCount = this.#bloomMaximumIterationCount;
		return maximumIterationCount > 0 ? System.Math.min(iterationCount, maximumIterationCount) : iterationCount;
	}

	//==============================================================================
	// 렌즈 글레어(별빛 줄) 설정. (기본 꺼짐, 켜면 블룸의 밝은 곳에서 줄 수만큼의 방향으로 빛줄기를 뻗어 블룸 판에 얹는다)
	// - 정석: 붕괴3rd 의 렌즈 글레어(Unite Tokyo 2018 발표 48 쪽 "Image Space Glare", "Lens glare", "Star streak", https://docswell.com/s/UnityJapan/KWLQP5-unite-tokyo-20183rd)
	// - 셈은 Kawase 2003 GDC 발표 "Frame Buffer Postprocessing Effects in DOUBLE-S.T.E.A.L (Wreckless)" 의 Light streak 꼴이다.
	//   (발표 자료 http://www.daionet.gr.jp/~masa/archives/GDC2003_DSTEAL.ppt 의 "b = 4^(n-1)", "color weight[s] = a^(b*s)", "a: attenuation(about ~0.9-0.95)", "n=2 or 3 for good results", "2, 4, 6 or 8 directions")
	//   씬을 1/4 해상도로 줄이며 블룸 문턱(기본 블룸은 setBloom 의 시작과 끝, 다단 블룸은 setBloomLevels 의 문턱과 무릎)으로 밝은 곳을 뽑고,
	//   줄마다 passCount 번 방향 흐림을 건다. n 번째 패스는 b = 4^(n-1) 텍셀 걸음으로 표본 넷(s = 0 ~ 3)을 읽어 무게 attenuation^(b x s) 로 더한다.
	//   패스를 거듭하면 한 줄은 0 ~ 4^passCount - 1 텍셀 거리 d 마다 무게 attenuation^d 가 된다. (패스 3 이면 64 텍셀, 1/4 해상도라 씬 판 화소로 약 256)
	//   발표 자료는 무게를 나누지 않고 8 비트 판에 그려 패스마다 1 에서 잘린 뒤 끝에 세기를 곱한다. 여기는 실수 판에서 밝기가 터지지 않게 패스마다 무게를 그 합으로 나눈다.
	//   (줄의 꼴은 같고 상수 배만 다르다, 한 줄의 빛 양이 밝은 곳의 빛 양과 같다) 줄들을 더해 strength / streakCount 를 곱해(DirectX SDK HDRLighting 처럼 줄을 평균) 블룸 판에 더한다.
	//   그래서 strength 는 밝은 곳 빛 가운데 줄로 가는 몫이고, 줄 수를 바꿔도 줄 전체의 밝기는 같다. 합성에서 블룸 세기(setBloom)를 같이 곱한다.
	// - 줄 방향은 화면 오른쪽이 0, 시계 반대쪽이 + 인 라디안이다. 줄 i 는 밝은 점에서 rotation + 2π x i / streakCount 쪽으로 뻗는다. (4 줄 기본은 오른쪽, 위, 왼쪽, 아래의 십자)
	// - 블룸을 끄면(setBloom 의 켜기 false 나 세기 0) 글레어도 그리지 않는다. 블룸 판에 얹고 블룸 문턱을 같이 쓰기 때문이다.
	//   (유니티 URP 의 화면 공간 렌즈 플레어가 블룸과 같은 판에서 밝은 곳을 읽어 블룸 세기가 0 이면 나오지 않는 것과 같은 꼴)
	// - 글레어 판은 씬 판과 같은 정밀도다. (HDR 길은 RGBA16F 라 밝은 곳의 1 을 넘는 밝기가 줄 길이로 이어진다, 밝을수록 줄이 멀리까지 보인다) LDR 길은 RGBA8 이다.
	//   더하는 블룸 판이 RGBA8(기본 블룸)이면 얹은 값은 1 에서 잘린다.
	// - 줄 길이는 1/4 해상도 텍셀로 정해져 있어 씬 판이 클수록(해상도 배율, 화면 크기) 화면에 견준 줄이 짧아진다. (Kawase 원식 그대로) 대각 줄은 쌍선형 읽기로 조금 넓고 흐리다.
	// - 비용: 뽑기 1 패스, 줄 x 패스(기본 4 x 3 = 12) 패스, 얹기 1 패스(블룸 판 크기). 줄 패스는 1/4 해상도(씬 판 화소의 1/16)에서 표본 넷이다.
	//   타일 GPU 는 패스 수가 아프다. 합성 프로그램과 샘플러는 그대로다. 끄면(기본) 패스와 판을 쓰지 않고 화면이 바이트까지 그대로다.
	// - 빠진 칸은 기본값이다. 줄 수와 패스 수는 정수로 반올림해 한도 안에 넣고, 감쇠는 0 ~ 1, 세기는 0 이상으로 자른다.
	// - 줄 수와 패스 수는 엔진이 있으면 품질 항목 glareStreakCount, glarePassCount 를 따른다. 그 칸을 주면 그 항목은 따르지 않고 준 값을 쓴다. (빠진 칸은 품질 값, 켬과 세기는 게임 몫)
	//==============================================================================
	/**
	 * @param { object | null } options - { isEnabled (기본 false), streakCount (줄 수 2 ~ 8, 기본 4, 6 이나 8 도 흔함), passCount (줄마다 패스 1 ~ 4, 기본 3), attenuation (텍셀마다 감쇠 0 ~ 1, 기본 0.95, Kawase 는 0.9 ~ 0.95), strength (밝은 곳 빛 가운데 줄로 가는 몫, 기본 0.5, 1 을 넘어도 됨), rotation (라디안, 기본 0) }
	 * @example <caption>밝은 점에 여섯 줄 별빛 걸기</caption>
	 * import { ToonRenderer, PostProcessStack, MeshBuilder, createSphereGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height);
	 * postProcess.setBloom(true, 0.8, 0.9, 1.6);
	 * postProcess.setGlare({ isEnabled: true, streakCount: 6, passCount: 3, attenuation: 0.95, strength: 0.5, rotation: Math.PI / 12 });
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.1, 16, 12), Matrix4.createIdentity(), "#fff4d0", { glow: 6 });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * postProcess.begin([0.02, 0.02, 0.04]);
	 * renderer.beginFrameWithCamera(camera);
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 * if (postProcess.getGlare().streakCount !== 6) {
	 * 	throw new Error("streak count is not 6");
	 * }
	 */
	setGlare(options) {
		this.#glare = readGlareSettings(options);
		const isStreakCountGiven = options !== null && options !== undefined && typeof options.streakCount === "number" && System.Number.isFinite(options.streakCount);
		const isPassCountGiven = options !== null && options !== undefined && typeof options.passCount === "number" && System.Number.isFinite(options.passCount);
		const qualityFollowingItemSet = this.#qualityFollowingItemSet;
		if (isStreakCountGiven) {
			qualityFollowingItemSet.delete(QualityItem.glareStreakCount);
		}
		if (isPassCountGiven) {
			qualityFollowingItemSet.delete(QualityItem.glarePassCount);
		}
		// 주지 않은 칸이 품질을 따르면 기본값 대신 지금 품질 값을 바로 건다.
		const qualitySettings = readEngineQualitySettings();
		if (qualitySettings !== null) {
			this.applyGlareQuality(qualitySettings);
		}
	}

	//==============================================================================
	// 글레어 줄 수와 패스 수에 품질 값 걸기. (따르는 칸만)
	//==============================================================================
	/**
	 * @param { QualitySettings } qualitySettings - 엔진의 품질 설정.
	 * @private
	 */
	applyGlareQuality(qualitySettings) {
		const qualityFollowingItemSet = this.#qualityFollowingItemSet;
		const glare = this.#glare;
		if (qualityFollowingItemSet.has(QualityItem.glareStreakCount)) {
			glare.streakCount = readGlareStreakCount(qualitySettings.getValue(QualityItem.glareStreakCount));
		}
		if (qualityFollowingItemSet.has(QualityItem.glarePassCount)) {
			glare.passCount = readGlarePassCount(qualitySettings.getValue(QualityItem.glarePassCount));
		}
	}

	//==============================================================================
	// 렌즈 글레어 설정 반환.
	//==============================================================================
	/**
	 * @returns { object } { isEnabled, streakCount, passCount, attenuation, strength, rotation } (새 객체, 다듬은 값)
	 * @example <caption>한도 밖의 값이 다듬어진 것 보기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180);
	 * postProcess.setGlare({ isEnabled: true, streakCount: 12, passCount: 2.4 });
	 * const glare = postProcess.getGlare();
	 * if (glare.streakCount !== 8 || glare.passCount !== 2 || glare.attenuation !== 0.95) {
	 * 	throw new Error("glare settings are not clamped");
	 * }
	 */
	getGlare() {
		const glare = this.#glare;
		return { isEnabled: glare.isEnabled, streakCount: glare.streakCount, passCount: glare.passCount, attenuation: glare.attenuation, strength: glare.strength, rotation: glare.rotation };
	}

	//==============================================================================
	// 이번 프레임에 글레어를 그릴지. (켰고 세기가 0 보다 크며, 블룸이 켜져 블룸 세기가 0 보다 클 때)
	//==============================================================================
	/**
	 * @returns { boolean } 글레어 패스를 돌리면 true.
	 * @private
	 */
	isGlareDrawn() {
		const glare = this.#glare;
		return glare.isEnabled && glare.strength > 0 && this.#isBloomEnabled && this.#bloomStrength > 0;
	}

	//==============================================================================
	// 글레어 그리기. (밝은 곳 뽑기 → 줄마다 방향 흐림 패스 → 블룸 판에 더하기 섞기, setGlare 머리말의 셈)
	// - 부수 효과: 깊이 시험을 끄고, TEXTURE0 을 활성으로, 프레임버퍼 바인드와 뷰포트가 바뀐다. 섞기는 끄고 섞기 함수는 앞의 것으로 돌린다.
	//==============================================================================
	/**
	 * @param { WebGLTexture } sceneTexture - 씬 색 텍스처. (푼 것)
	 * @param { RenderTarget } bloomRenderTarget - 블룸 결과 판. (여기에 더한다)
	 * @private
	 */
	drawGlare(sceneTexture, bloomRenderTarget) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const glare = this.#glare;
		const sceneRenderTarget = this.#sceneRenderTarget;
		const sceneWidth = sceneRenderTarget.getWidth();
		const sceneHeight = sceneRenderTarget.getHeight();
		const target = this.readGlareTarget(System.Math.max(1, sceneWidth >> 2), System.Math.max(1, sceneHeight >> 2), this.#useFloatColor);
		const passes = this.readGlarePasses();
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		const blendSourceRGB = webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_SRC_RGB);
		const blendDestinationRGB = webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_DST_RGB);
		const blendSourceAlpha = webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_SRC_ALPHA);
		const blendDestinationAlpha = webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_DST_ALPHA);
		webGL2RenderingContext.blendFunc(webGL2RenderingContext.ONE, webGL2RenderingContext.ONE);

		// 1. 밝은 곳 뽑기. (씬 → 1/4 해상도, 블룸 문턱)
		const sourceRenderTarget = target.sourceRenderTarget;
		sourceRenderTarget.bind();
		webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
		const extractPass = passes.extractPass;
		extractPass.useProgram();
		webGL2RenderingContext.uniform1i(extractPass.getUniformLocation("sceneTexture"), 0);
		webGL2RenderingContext.uniform2f(extractPass.getUniformLocation("sceneTexel"), 1 / sceneWidth, 1 / sceneHeight);
		if (this.#multiLevelBloomEffect !== null) {
			webGL2RenderingContext.uniform3f(extractPass.getUniformLocation("thresholdSettings"), this.#bloomThreshold, this.#bloomKnee, 1);
		}
		else {
			webGL2RenderingContext.uniform3f(extractPass.getUniformLocation("thresholdSettings"), this.#bloomThresholdStart, this.#bloomThresholdEnd, 0);
		}
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sceneTexture);
		extractPass.draw();

		// 2. 줄 합 판 비우기.
		const sumRenderTarget = target.sumRenderTarget;
		sumRenderTarget.bind();
		webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);

		// 3. 줄마다 패스. (마지막 패스는 줄 합 판에 더하기 섞기로)
		const streakPass = passes.streakPass;
		streakPass.useProgram();
		webGL2RenderingContext.uniform1i(streakPass.getUniformLocation("sourceTexture"), 0);
		const sampleStepLocation = streakPass.getUniformLocation("sampleStep");
		const sampleWeightsLocation = streakPass.getUniformLocation("sampleWeights");
		const streakCount = glare.streakCount;
		const passCount = glare.passCount;
		const attenuation = glare.attenuation;
		const workRenderTargetList = target.workRenderTargetList;
		const sourceTexture = sourceRenderTarget.getColorTexture(0);
		for (let streakIndex = 0; streakIndex < streakCount; ++streakIndex) {
			const angle = glare.rotation + System.Math.PI * 2 * streakIndex / streakCount;
			const directionU = System.Math.cos(angle) / target.width;
			const directionV = System.Math.sin(angle) / target.height;
			let readTexture = sourceTexture;
			let stepLength = 1;
			for (let passIndex = 0; passIndex < passCount; ++passIndex) {
				const isLastPass = passIndex === passCount - 1;
				let writeRenderTarget = sumRenderTarget;
				if (isLastPass) {
					sumRenderTarget.bind();
					webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
				}
				else {
					writeRenderTarget = workRenderTargetList[passIndex & 1];
					writeRenderTarget.bind();
					webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
					webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
				}
				webGL2RenderingContext.uniform2f(sampleStepLocation, directionU * stepLength, directionV * stepLength);
				const secondWeight = System.Math.pow(attenuation, stepLength);
				const thirdWeight = System.Math.pow(attenuation, stepLength * 2);
				const fourthWeight = System.Math.pow(attenuation, stepLength * 3);
				const weightScale = 1 / (1 + secondWeight + thirdWeight + fourthWeight);
				webGL2RenderingContext.uniform4f(sampleWeightsLocation, weightScale, secondWeight * weightScale, thirdWeight * weightScale, fourthWeight * weightScale);
				webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, readTexture);
				streakPass.draw();
				readTexture = writeRenderTarget.getColorTexture(0);
				stepLength *= GLARE_SAMPLE_COUNT;
			}
		}

		// 4. 블룸 판에 얹기. (쌍선형으로 키워 더하기 섞기)
		bloomRenderTarget.bind();
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		const addPass = passes.addPass;
		addPass.useProgram();
		webGL2RenderingContext.uniform1i(addPass.getUniformLocation("glareTexture"), 0);
		webGL2RenderingContext.uniform1f(addPass.getUniformLocation("glareStrength"), glare.strength / streakCount);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, sumRenderTarget.getColorTexture(0));
		addPass.draw();
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendFuncSeparate(blendSourceRGB, blendDestinationRGB, blendSourceAlpha, blendDestinationAlpha);
	}

	//==============================================================================
	// 글레어 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { object } { extractPass, streakPass, addPass }
	 * @private
	 */
	readGlarePasses() {
		if (this.#glarePasses === null) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			this.#glarePasses = {
				extractPass: new FullscreenPass(webGL2RenderingContext, GLARE_EXTRACT_FRAGMENT_SHADER),
				streakPass: new FullscreenPass(webGL2RenderingContext, GLARE_STREAK_FRAGMENT_SHADER),
				addPass: new FullscreenPass(webGL2RenderingContext, GLARE_ADD_FRAGMENT_SHADER),
			};
		}
		return this.#glarePasses;
	}

	//==============================================================================
	// 글레어 판 반환. (1/4 해상도 넷: 밝은 곳, 주고받는 둘, 줄 합. 정밀도가 같으면 있던 것을 크기만 맞추고, 다르면 다시 짓는다)
	//==============================================================================
	/**
	 * @param { number } width - 판 너비. (씬 판의 1/4)
	 * @param { number } height - 판 높이. (씬 판의 1/4)
	 * @param { boolean } useFloatColor - RGBA16F 판인지. (씬 판을 따른다)
	 * @returns { object } { sourceRenderTarget, workRenderTargetList, sumRenderTarget, width, height, useFloatColor }
	 * @private
	 */
	readGlareTarget(width, height, useFloatColor) {
		const existingTarget = this.#glareTarget;
		if (existingTarget !== null && existingTarget.useFloatColor === useFloatColor) {
			if (existingTarget.width !== width || existingTarget.height !== height) {
				existingTarget.sourceRenderTarget.resize(width, height);
				existingTarget.workRenderTargetList[0].resize(width, height);
				existingTarget.workRenderTargetList[1].resize(width, height);
				existingTarget.sumRenderTarget.resize(width, height);
				existingTarget.width = width;
				existingTarget.height = height;
			}
			return existingTarget;
		}
		this.deleteGlareTarget();
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const createRenderTarget = () => new RenderTarget(webGL2RenderingContext, width, height, false, { useFloatColor: useFloatColor });
		this.#glareTarget = {
			sourceRenderTarget: createRenderTarget(),
			workRenderTargetList: [createRenderTarget(), createRenderTarget()],
			sumRenderTarget: createRenderTarget(),
			width: width,
			height: height,
			useFloatColor: useFloatColor,
		};
		return this.#glareTarget;
	}

	//==============================================================================
	// 글레어 판 지우기.
	//==============================================================================
	/**
	 * @private
	 */
	deleteGlareTarget() {
		const target = this.#glareTarget;
		if (target === null) {
			return;
		}
		target.sourceRenderTarget.destroy();
		target.workRenderTargetList[0].destroy();
		target.workRenderTargetList[1].destroy();
		target.sumRenderTarget.destroy();
		this.#glareTarget = null;
	}

	//==============================================================================
	// 밝기 설정. (색 보정 맨 앞에서 곱한다, 1 이 그대로)
	//==============================================================================
	/**
	 * @param { number } brightness - 밝기 배. (0 이상, 1 이 그대로)
	 */
	setBrightness(brightness) {
		this.#brightness = System.Math.max(0, brightness);
	}

	//==============================================================================
	// 밝힌 자리 설정. (그 자리에서 수평 거리 innerRadius 안은 밝기 1, outerRadius 밖은 setBrightness 의 밝기, 사이는 부드럽게)
	// - 씬 깊이 텍스처(옵션 useDepthTexture)와 그 프레임의 보기와 투영의 역행렬로 화소마다 월드 자리를 되짚는다. 깊이 텍스처가 없으면 무시한다.
	// - 카메라가 움직이면 프레임마다 다시 준다. 아무것도 그리지 않은 바탕은 먼 면의 자리로 셈한다.
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } center - 밝힌 자리의 가운데. (월드, [x, y, z] 나 Vector3)
	 * @param { number } innerRadius - 밝기 1 인 수평 반지름. (월드 길이)
	 * @param { number } outerRadius - 이 밖은 setBrightness 의 밝기인 수평 반지름. (월드 길이)
	 * @param { Matrix4 } inverseViewProjectionMatrix - 이번 프레임 보기와 투영의 역행렬.
	 * @example <caption>어두운 장면에서 손전등 둘레만 밝히기</caption>
	 * import { PostProcessStack, Camera3D, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 640, 360, { useDepthTexture: true });
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 100);
	 * camera.lookAt(Vector3.create(0, 6, 8), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * postProcess.setBrightness(0.35);
	 * postProcess.setLitArea([0, 0, 0], 2, 4, camera.getInverseViewProjectionMatrix());
	 */
	setLitArea(center, innerRadius, outerRadius, inverseViewProjectionMatrix) {
		const safeOuterRadius = System.Math.max(0.0001, outerRadius);
		this.#litArea = {
			center: Vector3.from(center).toArray(),
			innerRadius: System.Math.max(0, System.Math.min(innerRadius, safeOuterRadius)),
			outerRadius: safeOuterRadius,
			inverseViewProjectionElements: System.Float32Array.from(inverseViewProjectionMatrix.getElements()),
		};
	}

	//==============================================================================
	// 밝힌 자리 풀기.
	//==============================================================================
	clearLitArea() {
		this.#litArea = null;
	}

	//==============================================================================
	// 색 보정 설정. (채도와 대비는 1 이 그대로, 색조와 안개빛은 sRGB [r, g, b] 0 ~ 1 과 섞는 양 0 ~ 1)
	// - 색조 색은 밝기(Rec. 709)를 1 로 맞춰 곱하므로 밝기는 그대로 두고 빛깔만 물든다.
	// - 안개빛은 어두운 곳일수록 그 색 쪽으로 끌어올린다. (양 x (1 - 밝기))
	//==============================================================================
	/**
	 * @param { number } saturation - 채도. (1 이 그대로, 0 이면 흑백)
	 * @param { number } contrast - 대비. (1 이 그대로)
	 * @param { Array<number> } toneColor - [r, g, b] 색조 색. (sRGB 0 ~ 1, 밝기를 1 로 맞춰 곱한다)
	 * @param { number } toneAmount - 색조를 섞는 양. (0 ~ 1)
	 * @param { Array<number> } hazeColor - [r, g, b] 안개빛 색. (sRGB 0 ~ 1)
	 * @param { number } hazeAmount - 안개빛을 섞는 양. (0 ~ 1, 어두운 곳일수록 세다)
	 * @example <caption>해 질 녘처럼 따뜻하고 뿌연 색</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360);
	 * postProcess.setBrightness(0.95);
	 * postProcess.setColorGrade(0.9, 1.1, [1, 0.75, 0.55], 0.35, [0.35, 0.25, 0.4], 0.2);
	 * postProcess.setVignette(0.25);
	 */
	setColorGrade(saturation, contrast, toneColor, toneAmount, hazeColor, hazeAmount) {
		const toneLuminance = toneColor[0] * 0.2126 + toneColor[1] * 0.7152 + toneColor[2] * 0.0722;
		const toneScale = toneLuminance > 0 ? 1 / toneLuminance : 1;
		this.#saturation = System.Math.max(0, saturation);
		this.#contrast = System.Math.max(0, contrast);
		this.#toneColor = [toneColor[0] * toneScale, toneColor[1] * toneScale, toneColor[2] * toneScale];
		this.#toneAmount = System.Math.max(0, System.Math.min(1, toneAmount));
		this.#hazeColor = [hazeColor[0], hazeColor[1], hazeColor[2]];
		this.#hazeAmount = System.Math.max(0, System.Math.min(1, hazeAmount));
	}

	//==============================================================================
	// 가장자리 어둡게 설정. (0 이 없음, 1 이면 구석이 까맣게)
	//==============================================================================
	/**
	 * @param { number } vignetteStrength - 가장자리를 어둡게 하는 세기. (0 이 없음, 1 이면 구석이 까맣게)
	 */
	setVignette(vignetteStrength) {
		this.#vignetteStrength = System.Math.max(0, vignetteStrength);
	}

	//==============================================================================
	// 톤매핑 곡선 고르기. (ToneMapping, 처음은 aces)
	// - 노출(setExposure)을 곱한 선형 색에 곡선을 걸어 0 ~ 1 로 접고, 그 뒤 감마나 sRGB 곡선과 색 보정은 그대로다. HDR 길에서만 쓴다. (LDR 길은 톤매핑이 없다)
	// - whitePoint 는 hable 과 reinhard 의 흰 점이다. (노출을 곱한 선형 값, 이 값 이상이 흰색, 빠지면 hable 11.2, reinhard 4) 다른 곡선은 쓰지 않는다.
	//   hable 은 Hable 2010 의 셰이더처럼 노출 배 2 를 곱해 곡선에 넣고 곡선(흰 점)으로 나눈다. reinhard 는 Reinhard 2002 식 4 를 채널마다 건다. (논문은 휘도에 건다)
	//   neutral 은 Khronos PBR Neutral 명세 식 그대로다. (F90 0.04, Ks 0.76, Kd 0.15, 0.08 ~ 0.8 의 색은 0.04 를 빼고 그대로, 색조 이동 없음)
	// - 곡선마다 합성 프로그램을 따로 지어(처음 쓸 때) 고른 곡선의 셈만 든다. aces 는 지금까지의 프로그램 그대로다.
	// - 모르는 곡선 이름은 던진다.
	//==============================================================================
	/**
	 * @param { string } toneMapping - ToneMapping 곡선. (aces, neutral, hable, reinhard, linear)
	 * @param { object | null } [options] - { whitePoint (hable, reinhard 의 흰 점, 0 보다 큰 수, 빠지면 곡선의 기본) }
	 * @example <caption>Uncharted 2 필름 곡선의 흰 점을 낮춰 밝은 곳을 일찍 하얗게</caption>
	 * import { PostProcessStack, ToneMapping } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180);
	 * postProcess.setExposure(1.5);
	 * postProcess.setToneMapping(ToneMapping.hable, { whitePoint: 6 });
	 * if (postProcess.getWhitePoint() !== 6) {
	 * 	throw new Error("white point is not 6");
	 * }
	 * postProcess.setToneMapping(ToneMapping.reinhard);
	 * if (postProcess.getWhitePoint() !== 4) {
	 * 	throw new Error("reinhard white point is not 4");
	 * }
	 */
	setToneMapping(toneMapping, options = null) {
		if (!System.Object.prototype.hasOwnProperty.call(TONE_MAPPING_DEFINE_TABLE, toneMapping)) {
			throw new System.Error("PostProcessStack.setToneMapping: 모르는 곡선 " + toneMapping);
		}
		const defaultWhitePoint = TONE_MAPPING_DEFAULT_WHITE_POINT_TABLE[toneMapping];
		let whitePoint = 0;
		if (defaultWhitePoint !== undefined) {
			const isWhitePointGiven = options !== null && typeof options.whitePoint === "number" && System.Number.isFinite(options.whitePoint) && options.whitePoint > 0;
			whitePoint = isWhitePointGiven ? options.whitePoint : defaultWhitePoint;
		}
		this.#toneMapping = toneMapping;
		this.#whitePoint = whitePoint;
	}

	//==============================================================================
	// 톤매핑 곡선 반환.
	//==============================================================================
	/**
	 * @returns { string } ToneMapping 곡선.
	 */
	getToneMapping() {
		return this.#toneMapping;
	}

	//==============================================================================
	// 톤매핑 흰 점 반환. (hable, reinhard 가 쓰는 값, 다른 곡선은 0)
	//==============================================================================
	/**
	 * @returns { number } 흰 점. (노출을 곱한 선형 값)
	 */
	getWhitePoint() {
		return this.#whitePoint;
	}

	//==============================================================================
	// 색 표 3D 텍스처 짓기. (readCubeColorLookup, readStripColorLookup 의 결과나 { size, data })
	// - data 는 N x N x N 칸의 [빨강, 초록, 파랑] 출력 값이고 빨강 번호가 가장 빨리, 파랑 번호가 가장 늦게 바뀐다. (.cube 표 차례, 텍스처의 x 가 빨강, y 가 초록, z 가 파랑)
	// - RGB16F 3D 텍스처(반정밀 실수, 0 ~ 1 밖의 값도 담는다)에 선형 거르기, 가장자리 붙임으로 올린다. (WebGL2 는 16 비트 실수 텍스처를 확장 없이 거른다)
	//   반정밀이라 1 부근 값의 간격은 1 / 2048 로 8 비트 화면 한 칸(1 / 255)보다 촘촘하다.
	// - 다 쓰면 deleteColorLookupTexture 로 지운다. (지은 쪽이 지운다, 후처리의 destroy 는 지우지 않는다)
	//==============================================================================
	/**
	 * @param { object } colorLookup - { size (2 ~ 256), data: Float32Array 나 숫자 배열 (size x size x size x 3) }
	 * @returns { WebGLTexture } 색 표 3D 텍스처.
	 * @example <caption>바꾸지 않는 항등 표(17 칸)를 지어 반만 섞기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const size = 17;
	 * const data = new Float32Array(size * size * size * 3);
	 * for (let blueIndex = 0; blueIndex < size; ++blueIndex) {
	 * 	for (let greenIndex = 0; greenIndex < size; ++greenIndex) {
	 * 		for (let redIndex = 0; redIndex < size; ++redIndex) {
	 * 			const offset = (redIndex + size * greenIndex + size * size * blueIndex) * 3;
	 * 			data[offset] = redIndex / (size - 1);
	 * 			data[offset + 1] = greenIndex / (size - 1);
	 * 			data[offset + 2] = blueIndex / (size - 1);
	 * 		}
	 * 	}
	 * }
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180);
	 * const colorLookupTexture = postProcess.createColorLookupTexture({ size: size, data: data });
	 * postProcess.setColorLookup(colorLookupTexture, 0.5);
	 * postProcess.setColorLookup(null);
	 * postProcess.deleteColorLookupTexture(colorLookupTexture);
	 */
	createColorLookupTexture(colorLookup) {
		const size = colorLookup.size;
		if (!System.Number.isInteger(size) || size < COLOR_LOOKUP_MINIMUM_SIZE || size > COLOR_LOOKUP_MAXIMUM_SIZE) {
			throw new System.Error("PostProcessStack.createColorLookupTexture: size 는 2 ~ 256 의 정수여야 한다 (" + size + ")");
		}
		const valueCount = size * size * size * 3;
		if (colorLookup.data === null || colorLookup.data === undefined || colorLookup.data.length !== valueCount) {
			throw new System.Error("PostProcessStack.createColorLookupTexture: data 는 size x size x size x 3 = " + valueCount + " 개여야 한다");
		}
		const data = colorLookup.data instanceof System.Float32Array ? colorLookup.data : new System.Float32Array(colorLookup.data);
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const texture = webGL2RenderingContext.createTexture();
		// 배열을 3D 텍스처에 올릴 때 뒤집기와 알파 곱하기가 켜져 있으면 GL 오류라 잠깐 끈다.
		const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
		const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
		const unpackAlignment = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_ALIGNMENT);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_ALIGNMENT, 4);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + COLOR_LOOKUP_TEXTURE_UNIT);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_3D, texture);
		webGL2RenderingContext.texImage3D(webGL2RenderingContext.TEXTURE_3D, 0, webGL2RenderingContext.RGB16F, size, size, size, 0, webGL2RenderingContext.RGB, webGL2RenderingContext.FLOAT, data);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_3D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_3D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_3D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_3D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_3D, webGL2RenderingContext.TEXTURE_WRAP_R, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_3D, null);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_ALIGNMENT, unpackAlignment);
		return texture;
	}

	//==============================================================================
	// 색 표 3D 텍스처 지우기. (지금 건 색 표면 먼저 뗀다, null 이면 하지 않는다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } texture - createColorLookupTexture 로 지은 텍스처.
	 */
	deleteColorLookupTexture(texture) {
		if (texture === null) {
			return;
		}
		if (this.#colorLookupTexture === texture) {
			this.#colorLookupTexture = null;
		}
		this.#webGL2RenderingContext.deleteTexture(texture);
	}

	//==============================================================================
	// 색 표 걸기. (null 이면 뗀다, 처음은 없음)
	// - 합성에서 색 보정(밝기, 채도, 색조, 안개빛, 대비) 뒤, 가장자리 어둡게 앞의 화면 색 c(감마를 건 색)를 0 ~ 1 로 자르고 색 표로 바꿔, 자른 색과 세기만큼 섞는다. (HDR 길과 LDR 길이 같은 자리)
	//   자르고 화면 색(sRGB 곡선) 쪽에서 읽어 섞는 것은 유니티 URP 의 ApplyColorGrading(userLut: saturate, GetLinearToSRGB, ApplyLut2D, lerp)과 같다.
	//   색 표 좌표는 c x (N - 1) / N + 0.5 / N 이라 끝 칸의 가운데를 읽는다. (유니티 URP 의 ApplyLut2D, 언리얼의 색 표 읽기와 같은 반 칸 옮김) GPU 의 3선형 거르기로 칸 사이를 섞는다.
	// - domain 은 .cube 의 입력 범위다. ({ domainMinimum, domainMaximum }, readCubeColorLookup 의 결과를 그대로 넘겨도 된다, 빠지면 0 ~ 1) c 를 (c - 아래 끝) / (위 끝 - 아래 끝) 로 옮겨 읽는다.
	// - 텍스처가 null 이거나 세기가 0 이면 걸지 않아 프로그램과 화면이 그대로다. 걸면 색 표를 읽는 합성 프로그램을 따로 짓는다. (처음 쓸 때)
	// - 세기는 유니티 URP 의 Contribution 과 같다. (0 ~ 1 로 자른다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } texture - createColorLookupTexture 로 지은 색 표. (null 이면 뗀다)
	 * @param { number } [strength] - 섞는 세기. (0 ~ 1, 기본 1)
	 * @param { object | null } [domain] - { domainMinimum: [r, g, b], domainMaximum: [r, g, b] } 입력 범위. (빠지면 0 ~ 1)
	 * @example <caption>.cube 글의 색 표를 80 % 세기로 걸기</caption>
	 * import { PostProcessStack, readCubeColorLookup } from "./vanilla.js";
	 * const cubeText = "LUT_3D_SIZE 2\n0 0 0\n0.9 0 0\n0 1 0\n0.9 1 0\n0 0 0.8\n0.9 0 0.8\n0 1 0.8\n0.9 1 0.8\n";
	 * const colorLookup = readCubeColorLookup(cubeText);
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180);
	 * const colorLookupTexture = postProcess.createColorLookupTexture(colorLookup);
	 * postProcess.setColorLookup(colorLookupTexture, 0.8, colorLookup);
	 * if (postProcess.getColorLookupTexture() !== colorLookupTexture || postProcess.getColorLookupStrength() !== 0.8) {
	 * 	throw new Error("color lookup is not set");
	 * }
	 */
	setColorLookup(texture, strength = 1, domain = null) {
		this.#colorLookupTexture = texture;
		this.#colorLookupStrength = System.Math.max(0, System.Math.min(1, strength));
		const domainMinimum = domain !== null && domain.domainMinimum !== undefined ? domain.domainMinimum : [0, 0, 0];
		const domainMaximum = domain !== null && domain.domainMaximum !== undefined ? domain.domainMaximum : [1, 1, 1];
		for (let channelIndex = 0; channelIndex < 3; ++channelIndex) {
			const domainRange = domainMaximum[channelIndex] - domainMinimum[channelIndex];
			if (!(domainRange > 0)) {
				throw new System.Error("PostProcessStack.setColorLookup: domainMinimum 이 domainMaximum 보다 작아야 한다");
			}
			this.#colorLookupScale[channelIndex] = 1 / domainRange;
			this.#colorLookupOffset[channelIndex] = -domainMinimum[channelIndex] / domainRange;
		}
	}

	//==============================================================================
	// 건 색 표 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 색 표 3D 텍스처.
	 */
	getColorLookupTexture() {
		return this.#colorLookupTexture;
	}

	//==============================================================================
	// 색 표 섞는 세기 반환.
	//==============================================================================
	/**
	 * @returns { number } 세기. (0 ~ 1)
	 */
	getColorLookupStrength() {
		return this.#colorLookupStrength;
	}

	//==============================================================================
	// 이번 합성에 색 표를 거는지. (텍스처가 있고 세기가 0 보다 클 때)
	//==============================================================================
	/**
	 * @returns { boolean } 색 표를 읽으면 참.
	 * @private
	 */
	isColorLookupApplied() {
		return this.#colorLookupTexture !== null && this.#colorLookupStrength > 0;
	}

	//==============================================================================
	// 이번 합성 프로그램 꺼내기. (톤매핑 곡선과 색 표와 알파 출력에 맞는 것, 기본은 생성 때 지은 것, 다른 것은 처음 쓸 때 짓는다)
	// - LDR 길은 톤매핑을 하지 않아 곡선을 가르지 않는다.
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 합성 패스.
	 * @private
	 */
	readCompositePass() {
		const defineList = [];
		const toneMappingDefine = this.#useFloatColor ? TONE_MAPPING_DEFINE_TABLE[this.#toneMapping] : null;
		if (toneMappingDefine !== null) {
			defineList.push(toneMappingDefine);
		}
		if (this.isColorLookupApplied()) {
			defineList.push("TOON_COLOR_LOOKUP");
		}
		if (this.#isAlphaOutputEnabled) {
			defineList.push(ALPHA_OUTPUT_DEFINE);
		}
		if (defineList.length === 0) {
			return this.#compositePass;
		}
		const passKey = defineList.join(" ");
		let compositePass = this.#compositePassTable.get(passKey);
		if (compositePass === undefined) {
			const compositeSource = this.#isAlphaOutputEnabled ? COMPOSITE_ALPHA_FRAGMENT_SHADER : COMPOSITE_FRAGMENT_SHADER;
			compositePass = new FullscreenPass(this.#webGL2RenderingContext, addColorSpaceDefine(addCompositeDefines(compositeSource, defineList), this.#colorSpace));
			this.#compositePassTable.set(passKey, compositePass);
		}
		return compositePass;
	}

	//==============================================================================
	// FXAA 와 대비 적응 샤픈 설정. (합성을 마친 화면 색에 거는 빠른 근사 안티에일리어싱, 처음은 꺼짐)
	// - 유니티 URP 카메라의 Fast Approximate Anti-aliasing (FXAA) 와 같은 자리다. MSAA(sampleCount)와 함께 써도 되고, MSAA 를 못 쓰거나 끈 기기에서 계단을 줄인다.
	// - 부르면 품질 항목 fxaa 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	// - sharpenStrength 는 FXAA 뒤 이웃 넷의 대비에 맞춘 샤픈 세기다. (0 이면 없음, 0.5 가 예제 값, AMD FidelityFX CAS 와 같은 뜻)
	// - 켜면 출력 크기의 RGBA8 판 하나와 전체 화면 패스 하나가 더 든다. 끄면 화면과 비용이 그대로다.
	//==============================================================================
	/**
	 * @param { boolean } isFxaaEnabled - FXAA 를 걸지.
	 * @param { number } [sharpenStrength] - FXAA 뒤 대비 적응 샤픈 세기. (0 이상, 기본 0)
	 * @example <caption>MSAA 없이 FXAA 와 샤픈으로 계단 줄이기</caption>
	 * import { ToonRenderer, PostProcessStack, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false });
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height, { sampleCount: 0 });
	 * postProcess.setFxaa(true, 0.5);
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#d0a070", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 100);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(1.5, 1.2, 2.5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * postProcess.begin([0.1, 0.12, 0.16]);
	 * renderer.beginFrameWithCamera(camera);
	 * renderer.drawMesh(mesh, Matrix4.createRotationY(0.4));
	 * renderer.endFrame();
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 * console.log(postProcess.isFxaaEnabled(), postProcess.getSharpenStrength());
	 */
	setFxaa(isFxaaEnabled, sharpenStrength = 0) {
		this.#qualityFollowingItemSet.delete(QualityItem.fxaa);
		this.#isFxaaEnabled = isFxaaEnabled === true;
		this.#sharpenStrength = System.Math.max(0, sharpenStrength);
	}

	//==============================================================================
	// FXAA 를 거는지. (setFxaa 의 값)
	//==============================================================================
	/**
	 * @returns { boolean } FXAA 를 걸면 true.
	 */
	isFxaaEnabled() {
		return this.#isFxaaEnabled;
	}

	//==============================================================================
	// 대비 적응 샤픈 세기. (setFxaa 의 둘째 값, 0 이면 없음)
	//==============================================================================
	/**
	 * @returns { number } 샤픈 세기.
	 */
	getSharpenStrength() {
		return this.#sharpenStrength;
	}

	//==============================================================================
	// 모서리 어둠(화면 공간 AO) 설정. (기본 꺼짐, 켜면 drawAmbientOcclusion 이 셈하고 몸 셰이더가 바탕빛에 곱한다)
	// - 벽과 바닥이 만나는 곳, 물건 밑, 발밑이 엷게 어두워진다. 세기 1 이면 가린 만큼 다 어둡고 0.5 면 그 반이다.
	// - 직접 빛 몫은 해가 비추는 곳에서 얼마나 보일지다. (유니티 URP SSAO 의 Direct Lighting Strength, HDRP 의 directLightingStrength)
	//   0 이면 바탕빛에만 곱하고, 1 이면 해, 채움빛, 점광과 스포트라이트의 확산과 반사광에도 보임을 다 곱한다. 칸(밝기 단계)을 고른 뒤에 곱해 칸 경계 자리는 그대로다.
	// - 부르면 품질 항목 ambientOcclusion, ambientOcclusionResolutionScale 을 따르지 않고 이 값을 쓴다. 꼴만 정하고 켬과 해상도는 단계에 맡기려면 setAmbientOcclusionParameters.
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 켤지.
	 * @param { number } [intensity] - 세기 0 ~ 1. (기본 0.5)
	 * @param { number } [radius] - 가림을 찾는 반지름. (월드 길이, 기본 0.5)
	 * @param { number } [resolutionScale] - 셈하는 해상도 배율 0.25 ~ 1. (기본 0.5, 흐림과 키우기는 선의 판 해상도)
	 * @param { number } [directLightingStrength] - 직접 빛에 미치는 몫 0 ~ 1. (기본 0, 바탕빛에만 곱함)
	 * @example <caption>바깥선 없는 장면에 모서리 어둠 켜기</caption>
	 * import { ToonRenderer, PostProcessStack, ToonDrawQueue, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height, { depthBits: 24 });
	 * postProcess.setAmbientOcclusion(true, 0.5, 0.5, 0.5, 0.5);
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(4, 0.2, 4), Matrix4.createTranslation(0, -0.1, 0), "#a0a8b0", { hasOutline: false });
	 * builder.addPart(createBoxGeometry(0.6, 0.6, 0.6), Matrix4.createTranslation(0, 0.3, 0), "#d08060", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(2, 2.5, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const queue = new ToonDrawQueue();
	 * queue.setPostProcess(postProcess);
	 * queue.addMesh(mesh, Matrix4.createIdentity());
	 * postProcess.begin([0.05, 0.05, 0.08]);
	 * queue.draw(renderer, camera);
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 * if (postProcess.getAmbientOcclusionTexture() === null || postProcess.getAmbientOcclusionDirectLightingStrength() !== 0.5) {
	 * 	throw new Error("ambient occlusion texture is missing");
	 * }
	 */
	setAmbientOcclusion(isEnabled, intensity = 0.5, radius = 0.5, resolutionScale = 0.5, directLightingStrength = 0) {
		this.#qualityFollowingItemSet.delete(QualityItem.ambientOcclusion);
		this.#qualityFollowingItemSet.delete(QualityItem.ambientOcclusionResolutionScale);
		this.#ambientOcclusion = {
			isEnabled: isEnabled === true,
			intensity: System.Math.max(0, System.Math.min(1, intensity)),
			radius: System.Math.max(0.0001, radius),
			resolutionScale: System.Math.max(0.25, System.Math.min(1, resolutionScale)),
			directLightingStrength: System.Math.max(0, System.Math.min(1, directLightingStrength)),
		};
	}

	//==============================================================================
	// 모서리 어둠 꼴 설정. (세기, 반지름, 직접 빛 몫만, 켬과 해상도 배율은 그대로 둔다)
	// - 켬과 해상도 배율은 품질 항목 ambientOcclusion, ambientOcclusionResolutionScale 이 정하고 꼴은 게임이 정할 때 쓴다. (부르는 것으로 따름을 끄지 않는다)
	// - setAmbientOcclusion 은 켬과 해상도까지 한 번에 받아 그 두 항목의 따름을 끈다.
	//==============================================================================
	/**
	 * @param { number } intensity - 세기 0 ~ 1.
	 * @param { number } radius - 가림을 찾는 반지름. (월드 길이)
	 * @param { number } directLightingStrength - 직접 빛에 미치는 몫 0 ~ 1.
	 * @example <caption>켬은 품질 단계에 맡기고 꼴만 정하기</caption>
	 * import { PostProcessStack, QualityItem } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360, { depthBits: 24 });
	 * postProcess.setAmbientOcclusionParameters(0.7, 0.4, 0.3);
	 * if (!postProcess.isQualityFollowing(QualityItem.ambientOcclusion) || postProcess.getAmbientOcclusion().intensity !== 0.7) {
	 * 	throw new Error("ambient occlusion parameters are not applied");
	 * }
	 */
	setAmbientOcclusionParameters(intensity, radius, directLightingStrength) {
		const ambientOcclusion = this.#ambientOcclusion;
		this.#ambientOcclusion = {
			isEnabled: ambientOcclusion.isEnabled,
			intensity: System.Math.max(0, System.Math.min(1, intensity)),
			radius: System.Math.max(0.0001, radius),
			resolutionScale: ambientOcclusion.resolutionScale,
			directLightingStrength: System.Math.max(0, System.Math.min(1, directLightingStrength)),
		};
	}

	//==============================================================================
	// 모서리 어둠 설정 반환.
	//==============================================================================
	/**
	 * @returns { object } { isEnabled, intensity, radius, resolutionScale, directLightingStrength } (새 객체)
	 */
	getAmbientOcclusion() {
		const ambientOcclusion = this.#ambientOcclusion;
		return { isEnabled: ambientOcclusion.isEnabled, intensity: ambientOcclusion.intensity, radius: ambientOcclusion.radius, resolutionScale: ambientOcclusion.resolutionScale, directLightingStrength: ambientOcclusion.directLightingStrength };
	}

	//==============================================================================
	// 모서리 어둠의 셈 방식 설정. (기본 standard, 켬과 세기와 반지름과 해상도 배율은 그대로 쓴다)
	// - light 는 폰에 맞춘 가벼운 방식이다. 기본 방식과 같은 지평선 적분(GTAO)을 칸마다 표본 48 개가 아니라 6 개로 셈하고, 깊이만 보는 흐림 한 번과 선형으로 한 번 읽는 키우기로 끝낸다.
	//   폰과 태블릿에서 모서리 어둠을 켠 값이 기본 방식의 4분의 1 ~ 3분의 1 이다. 어두운 정도는 비슷하고, 번지는 끝이 조금 덜 매끈하다. 반지름을 크게 주면(1 쯤) 옅은 얼룩이 보인다.
	// - 결과 텍스처의 꼴이 같아 몸 셰이더, 색, 다중 반사, 직접 빛 몫, 캡슐 가림은 어느 방식에서나 같게 걸린다. 처음 값이면 프로그램과 화면이 그대로다.
	// - 부르면 품질 항목 ambientOcclusionMethod 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { string } method - 셈 방식. (AmbientOcclusionMethod)
	 * @example <caption>폰에서는 가벼운 방식으로 셈하기</caption>
	 * import { PostProcessStack, AmbientOcclusionMethod, QualityItem } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360, { depthBits: 24 });
	 * postProcess.setAmbientOcclusion(true, 0.8, 0.5);
	 * postProcess.setAmbientOcclusionMethod(AmbientOcclusionMethod.light);
	 * if (postProcess.getAmbientOcclusionMethod() !== AmbientOcclusionMethod.light || postProcess.isQualityFollowing(QualityItem.ambientOcclusionMethod)) {
	 * 	throw new Error("ambient occlusion method is not set");
	 * }
	 */
	setAmbientOcclusionMethod(method) {
		if (!System.Object.values(AmbientOcclusionMethod).includes(method)) {
			throw new System.Error("PostProcessStack.setAmbientOcclusionMethod: 모르는 셈 방식 " + method);
		}
		this.#qualityFollowingItemSet.delete(QualityItem.ambientOcclusionMethod);
		this.#ambientOcclusionMethod = method;
	}

	//==============================================================================
	// 모서리 어둠의 셈 방식 반환.
	//==============================================================================
	/**
	 * @returns { string } 셈 방식. (AmbientOcclusionMethod)
	 */
	getAmbientOcclusionMethod() {
		return this.#ambientOcclusionMethod;
	}

	//==============================================================================
	// 모서리 어둠이 직접 빛에 미치는 몫 반환. (setAmbientOcclusion 의 다섯째 인자, 그리기 줄이 렌더러에 건다)
	//==============================================================================
	/**
	 * @returns { number } 0 ~ 1. (기본 0)
	 */
	getAmbientOcclusionDirectLightingStrength() {
		return this.#ambientOcclusion.directLightingStrength;
	}

	//==============================================================================
	// 모서리 어둠의 색 설정. (다 가린 곳의 색, 기본 검정, 애니메이션 채색처럼 가린 곳을 그늘 색으로 물들인다)
	// - 몸이 바탕빛에 곱하는 값이 보임 A 대신 mix(색, 1, A) 가 된다. 검정이면 A 그대로다. 직접 빛 몫이 있으면 직접 빛에는 1 - 몫 x (1 - 그 값) 을 곱한다.
	// - 모서리 어둠과 캡슐 가림이 같은 판을 쓰므로 둘 다에 걸린다. 그리기 줄(DrawQueue3D.setPostProcess)이 렌더러에 걸고 푼다. 그리기 줄 없이 그리면 ToonRenderer.setAmbientOcclusionColor 로 건다.
	// - 다중 반사(setAmbientOcclusionMultiBounce)를 켜면 그것이 먼저다. 검정에 다중 반사 끔이면 프로그램과 화면이 그대로다.
	//==============================================================================
	/**
	 * @param { Array<number> } color - [r, g, b] 선형 색. (채널마다 0 ~ 1 로 자른다)
	 * @example <caption>발밑의 어둠을 보랏빛으로</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180, { depthBits: 24 });
	 * postProcess.setAmbientOcclusion(true, 0.8, 0.5);
	 * postProcess.setAmbientOcclusionColor([0.2, 0.12, 0.3]);
	 * if (postProcess.getAmbientOcclusionColor()[0] !== 0.2) {
	 * 	throw new Error("ambient occlusion color is not set");
	 * }
	 */
	setAmbientOcclusionColor(color) {
		this.#ambientOcclusionColor = readAmbientOcclusionColorValue(color);
	}

	//==============================================================================
	// 모서리 어둠의 색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } [r, g, b] 선형 색. (새 배열)
	 */
	getAmbientOcclusionColor() {
		return this.#ambientOcclusionColor.slice();
	}

	//==============================================================================
	// 모서리 어둠의 다중 반사 설정. (기본 꺼짐, 가린 곳에서 다시 튀는 빛을 바탕색으로 셈한다)
	// - 몸이 바탕빛에 곱하는 값이 max(A, G(A, ρ)) 가 된다. G(A, ρ) = a A³ - b A² + c A, a = 2.0404 ρ - 0.3324, b = 4.7951 ρ - 0.6417, c = 2.7552 ρ + 0.6903 이고 ρ 는 화소의 바탕색이다.
	//   (모서리 어둠과 같은 논문, Jimenez 외 2016 식 33, https://www.activision.com/cdn/research/Practical_Real_Time_Strategies_for_Accurate_Indirect_Occlusion_NEW%20VERSION_COLOR.pdf)
	//   밝은 바탕색은 덜 어두워지고 색이 진한 바탕은 가린 곳이 제 색으로 물든다. 어두운 바탕색은 거의 그대로다.
	// - 켜면 setAmbientOcclusionColor 의 색은 쓰지 않는다.
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 켤지.
	 * @example <caption>밝은 벽이 만나는 모서리를 덜 탁하게</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180, { depthBits: 24 });
	 * postProcess.setAmbientOcclusion(true, 0.8, 0.5);
	 * postProcess.setAmbientOcclusionMultiBounce(true);
	 * if (!postProcess.isAmbientOcclusionMultiBounce()) {
	 * 	throw new Error("multi bounce is not enabled");
	 * }
	 */
	setAmbientOcclusionMultiBounce(isEnabled) {
		this.#isAmbientOcclusionMultiBounce = isEnabled === true;
	}

	//==============================================================================
	// 모서리 어둠의 다중 반사를 켰는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 켰으면 true.
	 */
	isAmbientOcclusionMultiBounce() {
		return this.#isAmbientOcclusionMultiBounce;
	}

	//==============================================================================
	// 모서리 어둠 판을 셀지. (GTAO 를 켰거나 캡슐 가림이 걸렸으면 true)
	// - 그리기 줄은 이것으로 선의 판(없으면 미리 그리기), drawAmbientOcclusion, 몸의 모서리 어둠 프로그램을 고른다. GTAO 만의 켬은 getAmbientOcclusion().isEnabled.
	//==============================================================================
	/**
	 * @returns { boolean } setAmbientOcclusion 으로 켰거나 isCapsuleOcclusionApplied 면 true.
	 */
	isAmbientOcclusionEnabled() {
		return this.#ambientOcclusion.isEnabled || this.isCapsuleOcclusionApplied();
	}

	//==============================================================================
	// 캐릭터 캡슐 가림 설정. (언리얼 Capsule Shadows 의 캡슐 간접 가림 갈래, 기본 없음)
	// - 캐릭터를 뼈 자리의 캡슐로 보고 둘레 바닥과 벽을 엷게 어둡힌다. 캡슐은 월드 자리이고 게임이 뼈 자리로 프레임마다 다시 건다. (8 개까지, 넘는 것은 버린다)
	// - 셈: 캡슐마다 선분에서 화소와 가장 가까운 점 c, d = c - p, a = clamp(dot(n, d / |d|), 0, 1) x (r / |d|)^2 x (1 - smoothstep(최대 x 0.5, 최대, |d|)),
	//   보임 = 캡슐마다 clamp(1 - a x 세기, 0, 1) 의 곱이다. 구 가림 해석식(Quilez 2006 https://iquilezles.org/articles/sphereao/)을 캡슐로 넓힌 근사라 짐작이다. (셈 원문은 못 찾았다)
	//   최대 거리 밖의 화소는 보임이 정확히 1 이라 화면이 그대로다. 캡슐 표면 자체(노멀이 캡슐 바깥을 보는 곳)는 내적이 0 이라 어둡히지 않는다.
	// - 자리: 모서리 어둠의 키우기 패스가 화소의 자리(깊이와 역투영)와 노멀(선의 판)로 캡슐 보임을 곱해 모서리 어둠 판에 쓴다. (결과 = 세기를 건 GTAO 보임 x 캡슐 보임)
	//   GTAO 를 끄고(setAmbientOcclusion(false)) 캡슐만 걸면 같은 판에 캡슐 보임만 쓰는 패스 하나를 그린다. 몸 셰이더는 그대로이고 직접 빛 몫(setAmbientOcclusion, setAmbientOcclusionParameters 의 셋째 인자)을 같이 쓴다.
	// - 품질 항목 ambientOcclusion 을 따르는 동안은 그 단계가 모서리 어둠을 끄면(낮음, 보통) 캡슐 가림도 끈다. 엔진이 없으면 늘 건다.
	//   단계와 상관없이 걸려면 setQualityFollowing(QualityItem.ambientOcclusion, false) 나 setAmbientOcclusion 으로 그 항목의 따름을 끈다.
	// - null 이나 빈 캡슐 목록이면 끈다. 끄면 프로그램과 화면이 그대로다.
	//==============================================================================
	/**
	 * @param { object | null } capsuleOcclusion - 캡슐 가림. (null 이면 끔)
	 * @param { Array<object> } capsuleOcclusion.capsules - 캡슐 목록. ({ start: [x, y, z], end: [x, y, z], radius } 월드, 8 개까지, 빈 목록이면 끔)
	 * @param { number } [capsuleOcclusion.strength] - 세기 0 ~ 1. (기본 1)
	 * @param { number | null } [capsuleOcclusion.maximumDistance] - 가림이 닿는 최대 거리. (월드 길이, 0.0001 이상, 기본 null 이면 캡슐마다 반지름 x 4)
	 * @example <caption>캐릭터 다리와 몸의 캡슐을 프레임마다 걸기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180, { depthBits: 24 });
	 * postProcess.setCapsuleOcclusion({
	 * 	capsules: [
	 * 		{ start: [-0.15, 0.1, 0], end: [-0.15, 0.8, 0], radius: 0.12 },
	 * 		{ start: [0.15, 0.1, 0], end: [0.15, 0.8, 0], radius: 0.12 },
	 * 		{ start: [0, 0.9, 0], end: [0, 1.4, 0], radius: 0.25 },
	 * 	],
	 * 	strength: 0.8,
	 * });
	 * if (!postProcess.isAmbientOcclusionEnabled() || postProcess.getCapsuleOcclusion().capsules.length !== 3) {
	 * 	throw new Error("capsule occlusion is not applied");
	 * }
	 * postProcess.setCapsuleOcclusion(null);
	 * if (postProcess.isAmbientOcclusionEnabled()) {
	 * 	throw new Error("capsule occlusion is not cleared");
	 * }
	 */
	setCapsuleOcclusion(capsuleOcclusion) {
		const capsuleList = [];
		const sourceCapsuleList = capsuleOcclusion !== null && capsuleOcclusion !== undefined && System.Array.isArray(capsuleOcclusion.capsules) ? capsuleOcclusion.capsules : [];
		for (const capsule of sourceCapsuleList.slice(0, CAPSULE_OCCLUSION_MAXIMUM_COUNT)) {
			capsuleList.push({ start: [capsule.start[0], capsule.start[1], capsule.start[2]], end: [capsule.end[0], capsule.end[1], capsule.end[2]], radius: System.Math.max(0, capsule.radius) });
		}
		const strength = capsuleList.length > 0 && capsuleOcclusion.strength !== undefined ? capsuleOcclusion.strength : 1;
		const maximumDistance = capsuleList.length > 0 && capsuleOcclusion.maximumDistance !== undefined && capsuleOcclusion.maximumDistance !== null ? System.Math.max(0.0001, capsuleOcclusion.maximumDistance) : null;
		this.#capsuleOcclusion = { capsules: capsuleList, strength: System.Math.max(0, System.Math.min(1, strength)), maximumDistance: maximumDistance };
	}

	//==============================================================================
	// 캐릭터 캡슐 가림 설정 반환.
	//==============================================================================
	/**
	 * @returns { object } { capsules: [{ start, end, radius }], strength, maximumDistance } (새 객체, 꺼졌으면 빈 목록, maximumDistance 가 null 이면 캡슐마다 반지름 x 4)
	 */
	getCapsuleOcclusion() {
		const capsuleOcclusion = this.#capsuleOcclusion;
		const capsuleList = capsuleOcclusion.capsules.map((capsule) => ({ start: capsule.start.slice(), end: capsule.end.slice(), radius: capsule.radius }));
		return { capsules: capsuleList, strength: capsuleOcclusion.strength, maximumDistance: capsuleOcclusion.maximumDistance };
	}

	//==============================================================================
	// 캐릭터 캡슐 가림이 이번 프레임에 걸리는지. (캡슐이 있고, 품질 항목 ambientOcclusion 을 따르는 동안은 그 단계가 모서리 어둠을 켰을 때)
	//==============================================================================
	/**
	 * @returns { boolean } 걸리면 true.
	 */
	isCapsuleOcclusionApplied() {
		return this.#capsuleOcclusion.capsules.length > 0 && (!this.#qualityFollowingItemSet.has(QualityItem.ambientOcclusion) || this.#qualityAmbientOcclusion !== false);
	}

	//==============================================================================
	// 깊이 림 설정. (캐릭터 윤곽 안쪽에 화면에서 일정한 폭의 밝은 테, 기본 꺼짐)
	// - 화소에서 보기 노멀이 화면에서 기운 쪽으로 폭(픽셀)만큼 간 자리의 깊이가 문턱보다 더 멀면 그 화소가 테다. 물체의 크기나 카메라와의 거리가 달라도 폭이 같다. 정면을 보는 평평한 면에는 테가 없다.
	//   몸 셰이더의 림(ToonLightResponse.setRimLight)은 노멀과 시선의 각으로 정해 면이 평평할수록 넓어지고, 이것은 깊이로 정해 폭이 고르다.
	// - 셈: 옮긴 자리 = 화소 + n.xy / max(|n.xy|, 0.5) x 폭, 떨어진 정도 = min(깊이(옮긴 자리) - 깊이(화소), 옮긴 자리의 접평면에서 화소까지의 거리), 림 = smoothstep(문턱, 문턱 x 1.5, 떨어진 정도),
	//   빛 몫 = mix(1, smoothstep(0, 0.3, dot(보기 노멀 xy, 화면에 내린 빛 쪽)), lightDirectionAmount), 씬 += 색 x 세기 x 림 x 빛 몫 x 그리기의 depthRimStrength.
	//   접평면 거리는 이어진 면을 거른다. 깊이 차만 보면 비스듬히 보는 먼 바닥이 통째로 테가 되고, 둥근 면을 가까이서 보면 테가 넓어진다.
	// - 노멀과 깊이는 재질의 DepthNormals 패스가 그리는 선의 판(ScreenOutline 의 판)이다. 화면 바깥선이나 모서리 어둠과 같이 쓰면 그 판을 다시 쓰고, 없으면 그리기 줄이 getAmbientOcclusionPrepass 로 그 판만 그린다.
	//   그 판이 없으면(그리기 줄에 맡기지도 drawDepthRim 을 부르지도 않으면) 그리지 않고 한 번 알린다. 그 판에 없는 것(비치는 것, SkinnedModel 처럼 콜백이 그린 것)에는 테가 생기지 않고, 테를 셀 때 빈 곳으로 본다.
	// - 그리는 자리: 불투명한 몸과 하늘 뒤, 바깥선과 비치는 것 앞에 씬 판에 더하기 섞기로 그린다. 바깥선 위에는 테가 서지 않고, 앞에 있는 비치는 것과 판에 없는 불투명한 것에 가린다. 톤매핑 앞이라 밝은 테는 블룸을 받는다.
	// - 폭은 출력 픽셀이다. 해상도 배율(setResolutionScale)을 낮춰도 화면에서 같은 폭이고, 선의 판에서 한 화소 밑으로는 내리지 않는다.
	// - 그리기마다의 세기는 그리기 줄에 담을 때 꼴 depthRimStrength(0 ~ 1, 기본 1)로 준다. 배경은 0 으로 둔다. 그리기 줄 없이 그리면 setDepthRimLineStrength 로 선 번호에 준다.
	// - 알파 출력(setAlphaOutput)을 켰으면 덮은 몫만큼만 더하고 알파는 바꾸지 않는다.
	// - 엔진이 있으면 품질 항목 depthRim 이 거짓인 단계(낮음)에서는 켜도 그리지 않는다. 단계와 상관없이 그리려면 setQualityFollowing(QualityItem.depthRim, false).
	// - 비용: 전체 화면 패스 하나, 화소마다 판 읽기 넷까지. 바깥선도 모서리 어둠도 없는 장면이면 DepthNormals 패스가 더 든다. 끄면 화면과 비용이 그대로다.
	//==============================================================================
	/**
	 * @param { object | null } options - 깊이 림. (null 이면 끔, 빠진 칸은 기본값)
	 * @param { boolean } [options.isEnabled] - 켤지. (기본 false)
	 * @param { number } [options.width] - 테의 폭. (출력 픽셀, 기본 2, 0 이면 그리지 않음)
	 * @param { number } [options.threshold] - 테로 볼 깊이 차. (월드 길이, 기본 0.1)
	 * @param { Array<number> } [options.color] - [r, g, b] 더할 색. (HDR 길은 선형 색, LDR 길은 화면 색, 기본 [1, 1, 1])
	 * @param { number } [options.strength] - 색에 곱할 세기. (0 이상, 기본 1, 0 이면 그리지 않음)
	 * @param { number } [options.lightDirectionAmount] - 빛 쪽에만 테를 남기는 몫 0 ~ 1. (기본 0 이면 둘레 모두, 1 이면 빛 쪽만)
	 * @param { Array<number> | null } [options.lightDirection] - [x, y, z] 빛이 비추는 방향. (월드, LightEnvironment.setSunDirection 과 같은 뜻, 기본 null 이면 그리는 렌더러의 해)
	 * @example <caption>캐릭터의 해 쪽 윤곽에만 테 두르기</caption>
	 * import { ToonRenderer, PostProcessStack, DrawQueue3D, MeshBuilder, createBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height, { depthBits: 24 });
	 * postProcess.setDepthRim({ isEnabled: true, width: 3, threshold: 0.1, color: [1, 0.9, 0.7], strength: 0.8, lightDirectionAmount: 1 });
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const floorBuilder = new MeshBuilder();
	 * floorBuilder.addPart(createBoxGeometry(6, 0.2, 6), Matrix4.createTranslation(0, -0.6, 0), "#708090", { hasOutline: false });
	 * const floorMesh = renderer.createMesh(floorBuilder.readArrays());
	 * const headBuilder = new MeshBuilder();
	 * headBuilder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createIdentity(), "#e0b8a0", { hasOutline: false });
	 * const headMesh = renderer.createMesh(headBuilder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(0, 0.6, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const queue = new DrawQueue3D();
	 * queue.setPostProcess(postProcess);
	 * queue.addMesh(floorMesh, Matrix4.createIdentity(), { depthRimStrength: 0 });
	 * queue.addMesh(headMesh, Matrix4.createIdentity());
	 * postProcess.begin([0.05, 0.05, 0.08]);
	 * queue.draw(renderer, camera);
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 * if (!postProcess.isDepthRimEnabled() || postProcess.getDepthRim().width !== 3) {
	 * 	throw new Error("depth rim is not enabled");
	 * }
	 */
	setDepthRim(options) {
		this.#depthRim = readDepthRimSettings(options);
	}

	//==============================================================================
	// 깊이 림 설정 반환.
	//==============================================================================
	/**
	 * @returns { object } { isEnabled, width, threshold, color, strength, lightDirectionAmount, lightDirection } (새 객체, 다듬은 값)
	 */
	getDepthRim() {
		const depthRim = this.#depthRim;
		return { isEnabled: depthRim.isEnabled, width: depthRim.width, threshold: depthRim.threshold, color: depthRim.color.slice(), strength: depthRim.strength, lightDirectionAmount: depthRim.lightDirectionAmount, lightDirection: depthRim.lightDirection !== null ? depthRim.lightDirection.slice() : null };
	}

	//==============================================================================
	// 깊이 림을 그릴지. (켰고 폭과 세기가 0 보다 크며, 품질 항목 depthRim 을 따르는 동안은 그 단계가 거짓이 아닐 때)
	// - 그리기 줄은 이것으로 선의 판을 그릴지와 drawDepthRim 을 부를지를 고른다.
	//==============================================================================
	/**
	 * @returns { boolean } 그리면 true.
	 */
	isDepthRimEnabled() {
		const depthRim = this.#depthRim;
		return depthRim.isEnabled && depthRim.width > 0 && depthRim.strength > 0 && (!this.#qualityFollowingItemSet.has(QualityItem.depthRim) || this.#qualityDepthRim !== false);
	}

	//==============================================================================
	// 선 번호 하나의 깊이 림 세기 설정. (0 ~ 1, 8 비트로 담는다, 처음은 모든 번호가 1)
	// - 그리기 줄은 그리기 꼴의 depthRimStrength 를 그 그리기의 선 번호(lineId, 없으면 담은 차례)에 걸고 그린 뒤 되돌린다. 같은 번호를 나눠 쓰는 그리기는 세기도 나눠 쓴다. (나중에 담은 것)
	// - 그리기 줄 없이 선의 판을 그리는 게임과, 인스턴스 버퍼의 instanceLineId 칸으로 번호를 주는 그리기는 이것으로 번호에 바로 준다.
	// - 표는 선 번호 전부를 덮는 128 x 128 찾기 텍스처다. (화면 바깥선의 setLineColor 와 같은 꼴, 모두 1 이면 읽지 않는다)
	//==============================================================================
	/**
	 * @param { number } lineId - 1 ~ SCREEN_OUTLINE_MAXIMUM_LINE_ID. (범위 밖이면 하지 않는다)
	 * @param { number } strength - 세기 0 ~ 1.
	 * @example <caption>그리기 줄 없이 바닥의 테 끄기</caption>
	 * import { ToonRenderer, PostProcessStack, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 300, 150, { depthBits: 24 });
	 * postProcess.setDepthRim({ isEnabled: true });
	 * const floorLineId = 1;
	 * const boxLineId = 2;
	 * postProcess.setDepthRimLineStrength(floorLineId, 0);
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c0a080", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const floorMatrix = Matrix4.createTranslation(0, -1, 0);
	 * const boxMatrix = Matrix4.createIdentity();
	 * const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const projectionMatrix = Matrix4.createPerspective(0.8, 2, 0.1, 50);
	 * postProcess.begin([0, 0, 0]);
	 * const prepass = postProcess.getAmbientOcclusionPrepass();
	 * if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
	 * 	prepass.drawMesh(mesh, floorMatrix, floorLineId);
	 * 	prepass.drawMesh(mesh, boxMatrix, boxLineId);
	 * 	prepass.endLineIds();
	 * }
	 * renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
	 * renderer.drawMesh(mesh, floorMatrix);
	 * renderer.drawMesh(mesh, boxMatrix);
	 * renderer.endFrame();
	 * const isDrawn = postProcess.drawDepthRim(prepass.getLineTarget(), viewMatrix, projectionMatrix, renderer.getLightSet().getLightEnvironment().getSunDirection());
	 * postProcess.end(null, [0, 0, 300, 150]);
	 * if (!isDrawn || postProcess.getDepthRimLineStrength(floorLineId) !== 0 || postProcess.getDepthRimLineStrength(boxLineId) !== 1) {
	 * 	throw new Error("depth rim is not drawn");
	 * }
	 */
	setDepthRimLineStrength(lineId, strength) {
		if (!System.Number.isInteger(lineId) || lineId < 1 || lineId > SCREEN_OUTLINE_MAXIMUM_LINE_ID) {
			return;
		}
		if (this.#depthRimStrengthTable === null) {
			this.#depthRimStrengthTable = new System.Uint8Array(LINE_STRENGTH_TABLE_WIDTH * LINE_STRENGTH_TABLE_WIDTH).fill(255);
		}
		const table = this.#depthRimStrengthTable;
		const value = System.Math.round(System.Math.max(0, System.Math.min(1, strength)) * 255);
		const previousValue = table[lineId];
		if (previousValue === value) {
			return;
		}
		if (previousValue === 255) {
			this.#depthRimStrengthCount += 1;
		}
		else if (value === 255) {
			this.#depthRimStrengthCount -= 1;
		}
		table[lineId] = value;
		this.#isDepthRimStrengthDirty = true;
	}

	//==============================================================================
	// 선 번호 하나의 깊이 림 세기 반환.
	//==============================================================================
	/**
	 * @param { number } lineId - 선 번호.
	 * @returns { number } 세기 0 ~ 1. (8 비트로 담은 값, 준 적 없거나 범위 밖이면 1)
	 */
	getDepthRimLineStrength(lineId) {
		const table = this.#depthRimStrengthTable;
		return table !== null && lineId >= 1 && lineId <= SCREEN_OUTLINE_MAXIMUM_LINE_ID ? table[lineId] / 255 : 1;
	}

	//==============================================================================
	// 선 번호마다의 깊이 림 세기 비우기. (모든 번호가 1 로 돌아간다)
	//==============================================================================
	clearDepthRimLineStrengths() {
		if (this.#depthRimStrengthCount === 0) {
			return;
		}
		this.#depthRimStrengthTable.fill(255);
		this.#depthRimStrengthCount = 0;
		this.#isDepthRimStrengthDirty = true;
	}

	//==============================================================================
	// 깊이 림 그리기. (지금 묶인 씬 판과 뷰포트에 더하기 섞기로, 꺼졌으면 아무것도 하지 않는다, setDepthRim 머리말)
	// - begin 뒤 불투명한 몸을 다 그리고, 바깥선(ScreenOutline.drawOutline)과 비치는 것 앞에 부른다. 그리기 줄에 맡겼으면(DrawQueue3D.setPostProcess) 줄이 부른다.
	// - 프로그램, 버텍스 어레이, 고른 유닛, 섞기, 깊이, 면 버리기, 가위 상태는 부르기 전으로 돌린다. 유닛 0 ~ 2 의 2D 텍스처 묶음은 푼다.
	//==============================================================================
	/**
	 * @param { object | null } lineTarget - ScreenOutline.getLineTarget() 의 결과. ({ lineTexture, depthTexture, width, height }, null 이면 그리지 않고 한 번 알린다)
	 * @param { Matrix4 } viewMatrix - 선의 판을 그린 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 선의 판을 그린 투영 행렬. (원근이나 직교)
	 * @param { Array<number> | null } [sunDirection] - [x, y, z] 해가 비추는 방향. (설정의 lightDirection 이 없을 때 쓴다, 기본 null 이면 둘 다 없을 때 빛 쪽을 가리지 않는다)
	 * @returns { boolean } 그렸으면 true.
	 */
	drawDepthRim(lineTarget, viewMatrix, projectionMatrix, sunDirection = null) {
		if (!this.isDepthRimEnabled()) {
			return false;
		}
		if (lineTarget === null || lineTarget === undefined) {
			this.warnMissingDepthRimTarget();
			return false;
		}
		this.#isDepthRimDrawn = true;
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const depthRim = this.#depthRim;
		const viewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
		const previousVertexArray = webGL2RenderingContext.getParameter(webGL2RenderingContext.VERTEX_ARRAY_BINDING);
		const previousActiveTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE);
		const previousDepthMask = webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_WRITEMASK);
		const previousDepthFunction = webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_FUNC);
		const previousBlendFunction = [webGL2RenderingContext.BLEND_SRC_RGB, webGL2RenderingContext.BLEND_DST_RGB, webGL2RenderingContext.BLEND_SRC_ALPHA, webGL2RenderingContext.BLEND_DST_ALPHA].map((name) => webGL2RenderingContext.getParameter(name));
		const capabilityList = [webGL2RenderingContext.DEPTH_TEST, webGL2RenderingContext.BLEND, webGL2RenderingContext.CULL_FACE].map((capability) => [capability, webGL2RenderingContext.isEnabled(capability)]);
		const pass = this.readDepthRimPass();
		const isLineStrengthEnabled = this.#depthRimStrengthCount > 0;
		if (isLineStrengthEnabled) {
			this.uploadDepthRimStrengthTable();
		}
		pass.useProgram();
		const textureList = [["lineTexture", lineTarget.lineTexture], ["depthTexture", lineTarget.depthTexture], ["lineStrengthTexture", isLineStrengthEnabled ? this.#depthRimStrengthTexture : null]];
		for (let unit = 0; unit < textureList.length; ++unit) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, textureList[unit][1]);
			webGL2RenderingContext.uniform1i(pass.getUniformLocation(textureList[unit][0]), unit);
		}
		const viewElements = viewMatrix.getElements();
		const projectionElements = projectionMatrix.getElements();
		webGL2RenderingContext.uniform1f(pass.getUniformLocation("lineStrengthEnabled"), isLineStrengthEnabled ? 1 : 0);
		webGL2RenderingContext.uniformMatrix4fv(pass.getUniformLocation("inverseProjectionMatrix"), false, Matrix4.createInverse(projectionMatrix).getElements());
		webGL2RenderingContext.uniformMatrix3fv(pass.getUniformLocation("viewRotation"), false, [viewElements[0], viewElements[1], viewElements[2], viewElements[4], viewElements[5], viewElements[6], viewElements[8], viewElements[9], viewElements[10]]);
		webGL2RenderingContext.uniform4f(pass.getUniformLocation("projectionDepthRow"), projectionElements[2], projectionElements[6], projectionElements[10], projectionElements[14]);
		webGL2RenderingContext.uniform4f(pass.getUniformLocation("projectionRow"), projectionElements[3], projectionElements[7], projectionElements[11], projectionElements[15]);
		// 폭은 출력 픽셀이라 해상도 배율과 선의 판의 몫을 곱해 선의 판 화소로 바꾼다. (한 화소 밑으로는 내리지 않는다)
		const sceneWidth = depthRim.width * this.#resolutionScale;
		webGL2RenderingContext.uniform2f(pass.getUniformLocation("rimOffset"), System.Math.max(1, sceneWidth * lineTarget.width / System.Math.max(1, viewport[2])), System.Math.max(1, sceneWidth * lineTarget.height / System.Math.max(1, viewport[3])));
		webGL2RenderingContext.uniform1f(pass.getUniformLocation("rimThreshold"), depthRim.threshold);
		// 빛 쪽(비추는 방향의 반대)을 보기 회전으로 돌려 화면에 내린다. (빛이 시선과 나란하면 화면에서 쪽이 없어 0)
		const lightDirection = depthRim.lightDirection !== null ? depthRim.lightDirection : sunDirection;
		let screenX = 0;
		let screenY = 0;
		if (lightDirection !== null) {
			const viewX = -(viewElements[0] * lightDirection[0] + viewElements[4] * lightDirection[1] + viewElements[8] * lightDirection[2]);
			const viewY = -(viewElements[1] * lightDirection[0] + viewElements[5] * lightDirection[1] + viewElements[9] * lightDirection[2]);
			const screenLength = System.Math.sqrt(viewX * viewX + viewY * viewY);
			if (screenLength > 0.000001) {
				screenX = viewX / screenLength;
				screenY = viewY / screenLength;
			}
		}
		webGL2RenderingContext.uniform2f(pass.getUniformLocation("rimLightDirection"), screenX, screenY);
		webGL2RenderingContext.uniform4f(pass.getUniformLocation("rimColor"), depthRim.color[0] * depthRim.strength, depthRim.color[1] * depthRim.strength, depthRim.color[2] * depthRim.strength, lightDirection !== null ? depthRim.lightDirectionAmount : 0);
		webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
		webGL2RenderingContext.depthMask(false);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		// 알파를 나르면 덮은 몫을 곱해 더한다. (빈 곳과 멀티샘플 가장자리의 빈 표본에는 더하지 않는다) 알파는 늘 그대로다.
		webGL2RenderingContext.blendFuncSeparate(this.#isAlphaOutputEnabled ? webGL2RenderingContext.DST_ALPHA : webGL2RenderingContext.ONE, webGL2RenderingContext.ONE, webGL2RenderingContext.ZERO, webGL2RenderingContext.ONE);
		pass.draw();
		for (let unit = textureList.length - 1; unit >= 0; --unit) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		}
		webGL2RenderingContext.blendFuncSeparate(previousBlendFunction[0], previousBlendFunction[1], previousBlendFunction[2], previousBlendFunction[3]);
		webGL2RenderingContext.depthMask(previousDepthMask);
		webGL2RenderingContext.depthFunc(previousDepthFunction);
		for (const [capability, isEnabled] of capabilityList) {
			if (isEnabled) {
				webGL2RenderingContext.enable(capability);
			}
			else {
				webGL2RenderingContext.disable(capability);
			}
		}
		webGL2RenderingContext.useProgram(previousProgram);
		webGL2RenderingContext.bindVertexArray(previousVertexArray);
		webGL2RenderingContext.activeTexture(previousActiveTexture);
		return true;
	}

	//==============================================================================
	// 깊이 림 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 패스.
	 * @private
	 */
	readDepthRimPass() {
		if (this.#depthRimPass === null) {
			this.#depthRimPass = new FullscreenPass(this.#webGL2RenderingContext, DEPTH_RIM_FRAGMENT_SHADER);
		}
		return this.#depthRimPass;
	}

	//==============================================================================
	// 선 번호마다의 깊이 림 세기를 텍스처에 올리기. (처음이면 짓고, 올린 것과 다를 때만 통째로 16 KB 를 올린다)
	//==============================================================================
	/**
	 * @private
	 */
	uploadDepthRimStrengthTable() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (this.#depthRimStrengthTexture === null) {
			this.#depthRimStrengthTexture = webGL2RenderingContext.createTexture();
			this.#uploadedDepthRimStrengthWords = null;
			this.#isDepthRimStrengthDirty = true;
		}
		if (!this.#isDepthRimStrengthDirty) {
			return;
		}
		this.#isDepthRimStrengthDirty = false;
		// 그리기 줄이 프레임마다 걸고 되돌려도 값이 같으면 올리지 않는다.
		const table = this.#depthRimStrengthTable;
		const words = new System.Uint32Array(table.buffer); // 4 바이트씩 견준다.
		const uploadedWords = this.#uploadedDepthRimStrengthWords;
		if (uploadedWords !== null) {
			let changedIndex = 0;
			while (changedIndex < words.length && words[changedIndex] === uploadedWords[changedIndex]) {
				changedIndex += 1;
			}
			if (changedIndex === words.length) {
				return;
			}
		}
		this.#uploadedDepthRimStrengthWords = words.slice();
		const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
		const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
		const unpackAlignment = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_ALIGNMENT);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_ALIGNMENT, 4);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE2);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, this.#depthRimStrengthTexture);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.R8, LINE_STRENGTH_TABLE_WIDTH, LINE_STRENGTH_TABLE_WIDTH, 0, webGL2RenderingContext.RED, webGL2RenderingContext.UNSIGNED_BYTE, table);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_ALIGNMENT, unpackAlignment);
	}

	//==============================================================================
	// 깊이 림을 켰는데 선의 판이 없는 것 알리기. (한 번)
	//==============================================================================
	/**
	 * @private
	 */
	warnMissingDepthRimTarget() {
		if (this.#isDepthRimTargetReported) {
			return;
		}
		this.#isDepthRimTargetReported = true;
		System.console.warn("PostProcessStack: 깊이 림을 켰지만 노멀과 깊이의 판(선의 판)이 없어 그리지 않습니다. (DrawQueue3D.setPostProcess 로 그리기 줄에 맡기거나, 선의 판을 그린 뒤 drawDepthRim 을 부릅니다)");
	}

	//==============================================================================
	// 표면 아래 흐림 설정. (살갗에 든 빛이 번져 나오는 것, 피부가 받은 확산 빛만 흐리고 반짝임은 또렷하게 둔다, 기본 꺼짐)
	// - 피부 재질(SkinMaterial 의 피부 부위)만 받는다. 재질의 흐림의 몫(setSubsurfaceAmount x setSubsurfaceFactor)이 0 이면 받지 않는다. 툰, Lit, Unlit 재질의 화면은 그대로다.
	// - 그리기 줄에 맡겨야 한다. (DrawQueue3D.setPostProcess) 줄이 불투명한 몸 바로 뒤에 피부만 한 번 더 그려 확산 조도를 받고, 깊이를 보며 흐린 뒤 씬 판에 차이를 더한다. 그래서 하늘, 바깥선, 비치는 것은 흐린 살갗 위에 그려진다.
	// - 앞을 가린 것(머리카락, 옷) 뒤의 살갗은 흐림에 들지 않는다. 깊이가 벌어진 곳(코와 뺨 사이)으로는 번지지 않는다.
	// - 확산 프로필은 언리얼 Subsurface Profile, 유니티 HDRP Diffusion Profile 자리다. 처음 값은 사람 피부다. 흐리기는 SubsurfaceScatteringEffect 의 분리형 커널이다.
	// - 실수 색 씬 판(useFloatColor)과 원근 보기에서만 그린다. 아니면 켜도 아무것도 하지 않는다.
	// - 비용: 피부를 한 번 더 그리기, 씬 깊이 옮기기 한 번, 씬 판 크기의 패스 셋(흐리기 가로와 세로, 더하기). 받는 재질을 담지 않은 프레임은 하지 않는다. 끄면 화면과 비용이 그대로다.
	//==============================================================================
	/**
	 * @param { object | null } options - 표면 아래 흐림. (null 이면 끔, 빠진 칸은 처음 값)
	 * @param { boolean } [options.isEnabled] - 켤지. (기본 false)
	 * @param { number } [options.scatterWidth] - 번지는 폭. (월드 길이, 기본 0.012 는 단위가 미터인 사람 얼굴)
	 * @param { Array<number> } [options.falloffColor] - 채널마다의 폴오프. ([r, g, b], 클수록 그 채널이 멀리 번진다, 기본 [1, 0.37, 0.3])
	 * @param { Array<number> } [options.strengthColor] - 채널마다의 산란 강도. ([r, g, b], 0 이면 번지지 않는다, 기본 [0.48, 0.41, 0.28])
	 * @example <caption>피부 공에 표면 아래 흐림 걸기</caption>
	 * import { ToonRenderer, PostProcessStack, DrawQueue3D, SkinMaterial, MeshBuilder, createSphereGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height, { depthBits: 24 });
	 * postProcess.setSubsurfaceScattering({ isEnabled: true, scatterWidth: 0.05 });
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 48, 32), Matrix4.createIdentity(), "#ffffff", {});
	 * const sphere = renderer.createMesh(builder.readArrays());
	 * const skinMaterial = new SkinMaterial({ name: "skin", baseColorFactor: [0.72, 0.46, 0.36] });
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.6, 0.1, 20);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(0, 0, 2.4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const queue = new DrawQueue3D();
	 * queue.setPostProcess(postProcess);
	 * queue.addMesh(sphere, Matrix4.createIdentity(), { material: skinMaterial });
	 * postProcess.begin([0.05, 0.05, 0.08]);
	 * queue.draw(renderer, camera);
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 * if (postProcess.getSubsurfaceScattering().scatterWidth !== 0.05) {
	 * 	throw new Error("subsurface scattering is not stored");
	 * }
	 */
	setSubsurfaceScattering(options) {
		this.#subsurfaceScattering = readSubsurfaceScatteringSettings(options);
	}

	//==============================================================================
	// 표면 아래 흐림 설정 반환.
	//==============================================================================
	/**
	 * @returns { object } { isEnabled, scatterWidth, falloffColor, strengthColor } (새 객체)
	 */
	getSubsurfaceScattering() {
		return readSubsurfaceScatteringSettings(this.#subsurfaceScattering);
	}

	//==============================================================================
	// 표면 아래 흐림을 그리는지 반환. (켰고, 폭이 0 보다 크고, 씬 판이 실수 색일 때)
	//==============================================================================
	/**
	 * @returns { boolean } 그리면 true.
	 */
	isSubsurfaceScatteringEnabled() {
		return this.#subsurfaceScattering.isEnabled && this.#subsurfaceScattering.scatterWidth > 0 && this.#useFloatColor;
	}

	//==============================================================================
	// 표면 아래 흐림의 판 열기. (그리기 줄이 부른다, 뒤이어 피부를 subsurface 패스로 그리고 endSubsurfaceScattering 을 부른다)
	//==============================================================================
	/**
	 * @param { Matrix4 } projectionMatrix - 이 프레임의 투영 행렬.
	 * @returns { boolean } 열었으면 true. (꺼졌거나 직교 보기이거나 판을 짓지 못하면 false)
	 * @private
	 */
	beginSubsurfaceScattering(projectionMatrix) {
		if (!this.isSubsurfaceScatteringEnabled() || System.Math.abs(projectionMatrix.getElements()[11]) < 0.5) {
			return false;
		}
		if (this.#subsurfaceScatteringPass === null) {
			this.#subsurfaceScatteringPass = new SubsurfaceScatteringPass(this.#webGL2RenderingContext);
		}
		return this.#subsurfaceScatteringPass.begin(this.#sceneRenderTarget);
	}

	//==============================================================================
	// 흐려서 씬 판에 더하기. (그리기 줄이 부른다, beginSubsurfaceScattering 이 true 였을 때)
	//==============================================================================
	/**
	 * @param { Matrix4 } projectionMatrix - 이 프레임의 투영 행렬.
	 * @param { number | null } projectedHeight - 그 투영이 덮는 높이. (픽셀, 화면 사각형의 높이, null 이면 씬 판 전체)
	 * @private
	 */
	endSubsurfaceScattering(projectionMatrix, projectedHeight) {
		this.#subsurfaceScatteringPass.end(projectionMatrix, projectedHeight !== null ? projectedHeight : this.#sceneRenderTarget.getHeight(), this.#subsurfaceScattering);
	}

	//==============================================================================
	// 화면 공간 반사 설정. (화면에 보이는 것을 바닥이나 물이나 금속에 비춘다, 기본 꺼짐)
	// - 화소마다 보기 광선을 노멀로 튕겨 화면을 걷고, 광선이 넘어 들어간 면의 화면 색을 가져와 반사하는 면에 섞는다. 화면에 보이는 불투명한 것만 비친다. 화면 밖, 가려진 뒤쪽, 하늘은 비치지 않고 그 자리는 몸이 그린 그대로다. (환경 반사나 반사 프로브가 있으면 그것이 남는다)
	// - 셈은 McGuire, Mara 2014 "Efficient GPU Screen-Space Ray Tracing"(JCGT 3(4), https://jcgt.org/published/0003/04/04/) 의 화면 선분 걷기다. 광선을 화면의 네 변과 가까운 면에서 자르고, 남은 길이를 maximumSteps 걸음 안에 끝까지 걷는다. (길면 보폭이 는다) 면을 넘은 걸음은 반씩 나눠 한 화소까지 좁힌다.
	//   면을 넘은 깊이가 thickness 보다 크면 그 뒤로 지나간 것으로 보고 계속 간다. 맞은 자리가 화면 끝에서 edgeFade 안이면 옅어지고, 거리가 maximumDistance 의 반을 넘으면 옅어져 끝에서 사라진다.
	// - 무엇이 반사하는지는 그리기마다다. 그리기 꼴 screenReflection(0 ~ 1)은 섞는 몫이고, 준 값 그대로 보는 각과 상관없이 섞는다. 주지 않으면 툰과 빛을 받지 않는 재질은 0 이고,
	//   LitMaterial 은 금속과 거칠기로 정한다. 정면 반사율은 비금속 0.04, 금속은 바탕색이고 비스듬히 볼수록 오른다. 거칠기가 maximumRoughness 의 반부터 옅어져 그 값에서 사라진다. (유니티, 언리얼도 거칠기로 정한다)
	//   LitMaterial 은 거칠기만큼 비친 그림도 흐리다. 닿은 곳은 또렷하고 멀수록 흐리다.
	//   금속과 거칠기, 글로시니스, 스페큘러 텍스처와 금속의 바탕색 텍스처가 있으면 화소마다 그 무늬를 따른다. (그런 재질이 있는 프레임만 선의 판이 반사율과 거칠기의 판을 하나 더 그린다) 꼭짓점 색, 틴트, 재질의 표면 조각이 바꾼 값은 읽지 않는다.
	//   screenReflection 을 준 그리기는 준 세기 그대로 섞고, 비친 그림을 흐리는 데만 거칠기와 그 텍스처를 쓴다.
	// - 세기를 준 그리기는 덮는다. 씬 = 씬 x (1 - 세기 x 맞은 몫) + 비친 색 x 세기 x 맞은 몫. (유니티 URP 화면 공간 반사의 afterOpaque 와 같은 자리와 섞기)
	//   재질로 정한 LitMaterial 은 바꾼다. 씬 = 씬 - 환경 반사 x 맞은 몫 + 비친 색 x 반사율 x 맞은 몫. 몸이 이미 더한 환경 반사와 반사 프로브가 비친 자리에서 빠지고 확산 빛은 남아, 두 번 비치지 않는다.
	//   그리기 줄이 그리는 동안 그 몸은 이 화소의 밝기 가운데 환경 반사의 몫을 씬 판의 알파에 적고, 섞기가 그 몫을 지운 뒤 알파를 1 로 돌린다. 몫은 밝기 하나라 하늘빛의 색이 아주 진하면 확산 빛의 색이 조금 옮겨 간다.
	//   알파가 덮은 몫인 알파 출력(setAlphaOutput)에서는 LitMaterial 도 덮는다. 금속은 다 바뀌고, 비금속은 환경 반사가 반사율만큼만 지워져 비친 것과 하늘이 옅게 겹친다. (정면에서 0.96 이 남고 비스듬할수록 사라진다)
	//   두 길 모두 비친 색이 제 안개를 들고 온 만큼 그 자리의 안개를 지우니 안개가 두 번 걸리지 않는다.
	// - quantizeSteps 를 주면 비친 색의 밝기를 그 계단 수로 끊는다. (밝기 x 계단 수를 반올림해 나눈다, 툰 장면의 칸 진 반사)
	// - 그리는 자리: 불투명한 몸과 하늘 뒤, 깊이 림과 바깥선과 비치는 것 앞이다. 그래서 반사에는 바깥선과 비치는 것이 비치지 않고, 반사하는 면 앞의 비치는 것은 반사 위에 덮인다. 톤매핑 앞이라 밝은 반사는 블룸을 받는다.
	// - 노멀과 깊이는 재질의 DepthNormals 패스가 그리는 선의 판(ScreenOutline 의 판)이다. 화면 바깥선, 모서리 어둠, 깊이 림과 같이 쓰면 그 판을 다시 쓰고, 없으면 그리기 줄이 getAmbientOcclusionPrepass 로 그 판만 그린다.
	//   그 판에 없는 것(비치는 것, SkinnedModel 처럼 콜백이 그린 것)은 광선이 지나가니 비치지 않는다. 노멀 맵은 그 판에 들지 않아 반사는 모형의 노멀을 따른다.
	// - 알파 출력(setAlphaOutput)을 켰으면 덮은 몫만큼만 섞고 알파는 바꾸지 않는다. 빈 곳에는 반사가 생기지 않는다.
	// - LDR 길(useFloatColor 가 거짓)은 화면 색끼리 섞는다.
	// - 엔진이 있으면 품질 항목 screenSpaceReflection 이 거짓인 단계(낮음, 보통)에서는 켜도 그리지 않는다. 단계와 상관없이 그리려면 setQualityFollowing(QualityItem.screenSpaceReflection, false).
	//   판 해상도 배율과 걸음 수도 품질 항목 screenSpaceReflectionResolutionScale, screenSpaceReflectionStepCount 를 따른다. 그 칸을 주면 그 항목은 따르지 않고 준 값을 쓴다.
	// - 멀티샘플 씬 판이면 물체의 윤곽에서 한 화소에 반사하는 면과 물체가 함께 든다. 그 화소도 반사하는 면이 덮은 몫만큼 반사가 섞여, 물체가 바닥에 닿는 선에 원래 하늘 반사가 줄로 남지 않는다.
	// - 비용: 씬 판 풀기 한 번(멀티샘플일 때), 줄인 판의 반사하는 칸마다 걸음 수까지 깊이 읽기, 온 해상도에서 맞은 자리를 다시 찾는 패스 하나(반사가 맞은 화소마다 판 읽기 스무 번 남짓, 배율 1 이면 없다)와 섞기 패스 하나.
	//   재질로 반사하는 LitMaterial 이 있으면 섞기가 하나, 멀티샘플이면 하나 더 는다. 거친 LitMaterial 이 있으면 씬을 반으로 줄인 밉이 더 든다. 비친 색의 판은 선의 판과 같은 크기다.
	//   반사하는 그리기가 없으면 아무것도 하지 않는다. 끄면 화면과 비용이 그대로다.
	//==============================================================================
	/**
	 * @param { object | null } options - 화면 공간 반사. (null 이면 끔, 빠진 칸은 기본값)
	 * @param { boolean } [options.isEnabled] - 켤지. (기본 false)
	 * @param { number } [options.resolutionScale] - 광선을 걷는 판의 해상도 배율. (0.25 ~ 1, 선의 판에 대한 몫, 기본 0.5, 줄여도 비친 윤곽과 색은 온 해상도의 화소마다 다시 찾는다)
	 * @param { number } [options.maximumSteps] - 광선마다의 걸음 수. (1 ~ 256, 기본 48, 적으면 얇은 것을 건너뛴다)
	 * @param { number } [options.thickness] - 맞은 것으로 볼 면 뒤의 깊이. (월드 길이, 기본 0.1)
	 * @param { number } [options.maximumDistance] - 광선의 길이. (월드 길이, 기본 10, 0 이면 그리지 않음)
	 * @param { number } [options.quantizeSteps] - 비친 색의 밝기 계단 수. (0 ~ 256, 기본 0 이면 끊지 않음)
	 * @param { number } [options.edgeFade] - 화면 끝에서 옅어지는 폭. (화면 크기에 대한 몫 0 ~ 0.5, 기본 0.1, 0 이면 옅어지지 않음)
	 * @param { number } [options.maximumRoughness] - 재질의 반사가 사라지는 거칠기. (0 ~ 1, 기본 0.6, screenReflection 을 준 그리기에는 걸지 않는다)
	 * @example <caption>바닥에 상자 비추기</caption>
	 * import { ToonRenderer, PostProcessStack, DrawQueue3D, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, canvas.width, canvas.height, { depthBits: 24 });
	 * postProcess.setScreenReflection({ isEnabled: true, maximumDistance: 6 });
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const floorBuilder = new MeshBuilder();
	 * floorBuilder.addPart(createBoxGeometry(6, 0.2, 6), Matrix4.createTranslation(0, -0.1, 0), "#405060", { hasOutline: false });
	 * const floorMesh = renderer.createMesh(floorBuilder.readArrays());
	 * const boxBuilder = new MeshBuilder();
	 * boxBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createTranslation(0, 0.5, 0), "#e08040", { hasOutline: false });
	 * const boxMesh = renderer.createMesh(boxBuilder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.setAspectRatio(canvas.width / canvas.height);
	 * camera.lookAt(Vector3.create(0, 1.2, 4), Vector3.create(0, 0.3, 0), Vector3.create(0, 1, 0));
	 * const queue = new DrawQueue3D();
	 * queue.setPostProcess(postProcess);
	 * queue.addMesh(floorMesh, Matrix4.createIdentity(), { screenReflection: 0.5 });
	 * queue.addMesh(boxMesh, Matrix4.createIdentity());
	 * postProcess.begin([0.05, 0.05, 0.08]);
	 * queue.draw(renderer, camera);
	 * postProcess.end(null, [0, 0, canvas.width, canvas.height]);
	 * if (!postProcess.isScreenReflectionEnabled() || postProcess.getScreenReflection().maximumDistance !== 6) {
	 * 	throw new Error("screen reflection is not enabled");
	 * }
	 */
	setScreenReflection(options) {
		this.#screenReflection = readScreenReflectionSettings(options);
		const isNumberGiven = (name) => options !== null && options !== undefined && typeof options[name] === "number" && System.Number.isFinite(options[name]);
		const qualityFollowingItemSet = this.#qualityFollowingItemSet;
		if (isNumberGiven("resolutionScale")) {
			qualityFollowingItemSet.delete(QualityItem.screenSpaceReflectionResolutionScale);
		}
		if (isNumberGiven("maximumSteps")) {
			qualityFollowingItemSet.delete(QualityItem.screenSpaceReflectionStepCount);
		}
		// 주지 않은 칸이 품질을 따르면 기본값 대신 지금 품질 값을 바로 건다.
		const qualitySettings = readEngineQualitySettings();
		if (qualitySettings !== null) {
			this.applyScreenReflectionQuality(qualitySettings);
		}
	}

	//==============================================================================
	// 화면 공간 반사의 판 해상도 배율과 걸음 수에 품질 값 걸기. (따르는 칸만)
	//==============================================================================
	/**
	 * @param { QualitySettings } qualitySettings - 엔진의 품질 설정.
	 * @private
	 */
	applyScreenReflectionQuality(qualitySettings) {
		const qualityFollowingItemSet = this.#qualityFollowingItemSet;
		const screenReflection = this.#screenReflection;
		if (qualityFollowingItemSet.has(QualityItem.screenSpaceReflectionResolutionScale)) {
			screenReflection.resolutionScale = qualitySettings.getValue(QualityItem.screenSpaceReflectionResolutionScale);
		}
		if (qualityFollowingItemSet.has(QualityItem.screenSpaceReflectionStepCount)) {
			screenReflection.maximumSteps = qualitySettings.getValue(QualityItem.screenSpaceReflectionStepCount);
		}
	}

	//==============================================================================
	// 화면 공간 반사 설정 반환.
	//==============================================================================
	/**
	 * @returns { object } { isEnabled, resolutionScale, maximumSteps, thickness, maximumDistance, quantizeSteps, edgeFade, maximumRoughness } (새 객체, 다듬은 값)
	 */
	getScreenReflection() {
		return System.Object.assign({}, this.#screenReflection);
	}

	//==============================================================================
	// 화면 공간 반사를 그릴지. (켰고 광선의 길이가 0 보다 크며, 품질 항목 screenSpaceReflection 을 따르는 동안은 그 단계가 거짓이 아닐 때)
	// - 그리기 줄은 이것과 반사하는 그리기가 있는지로 선의 판을 그릴지와 drawScreenReflection 을 부를지를 고른다.
	//==============================================================================
	/**
	 * @returns { boolean } 그리면 true.
	 */
	isScreenReflectionEnabled() {
		const screenReflection = this.#screenReflection;
		return screenReflection.isEnabled && screenReflection.maximumDistance > 0 && (!this.#qualityFollowingItemSet.has(QualityItem.screenSpaceReflection) || this.#qualityScreenReflection !== false);
	}

	//==============================================================================
	// 화면 공간 반사의 패스와 표 꺼내기. (처음 부를 때 짓는다, 셰이더는 그릴 때나 prewarm 이 짓는다)
	//==============================================================================
	/**
	 * @returns { ScreenReflectionEffect } 효과.
	 * @private
	 */
	readScreenReflectionEffect() {
		if (this.#screenReflectionEffect === null) {
			this.#screenReflectionEffect = new ScreenReflectionEffect(this.#webGL2RenderingContext);
		}
		return this.#screenReflectionEffect;
	}

	//==============================================================================
	// 선 번호 하나의 반사 세기 설정. (0 ~ 1, 8 비트로 담는다, 처음은 모든 번호가 0)
	// - 그리기 줄은 그리기 꼴의 screenReflection 이나 재질의 값을 그 그리기의 선 번호(lineId, 없으면 담은 차례)에 걸고 그린 뒤 되돌린다. 같은 번호를 나눠 쓰는 그리기는 값도 나눠 쓴다. (나중에 담은 것)
	// - 그리기 줄 없이 선의 판을 그리는 게임과, 인스턴스 버퍼의 instanceLineId 칸으로 번호를 주는 그리기는 이것으로 번호에 바로 준다.
	//==============================================================================
	/**
	 * @param { number } lineId - 1 ~ SCREEN_OUTLINE_MAXIMUM_LINE_ID. (범위 밖이면 하지 않는다)
	 * @param { number } strength - 세기 0 ~ 1. (보는 각과 상관없이 섞는 몫, 0 이면 반사하지 않는다)
	 * @param { number } [roughness] - 비친 그림을 흐리는 거칠기 0 ~ 1. (기본 0 이면 또렷하다)
	 * @example <caption>그리기 줄 없이 바닥에 비추기</caption>
	 * import { ToonRenderer, PostProcessStack, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 300, 150, { depthBits: 24 });
	 * postProcess.setScreenReflection({ isEnabled: true });
	 * const floorLineId = 1;
	 * const boxLineId = 2;
	 * postProcess.setScreenReflectionLineStrength(floorLineId, 1);
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setHdrOutput(postProcess.getUseFloatColor());
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c0a080", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const floorMatrix = Matrix4.createTranslation(0, -1, 0);
	 * const boxMatrix = Matrix4.createIdentity();
	 * const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const projectionMatrix = Matrix4.createPerspective(0.8, 2, 0.1, 50);
	 * postProcess.begin([0, 0, 0]);
	 * const prepass = postProcess.getAmbientOcclusionPrepass();
	 * if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
	 * 	prepass.drawMesh(mesh, floorMatrix, floorLineId);
	 * 	prepass.drawMesh(mesh, boxMatrix, boxLineId);
	 * 	prepass.endLineIds();
	 * }
	 * renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
	 * renderer.drawMesh(mesh, floorMatrix);
	 * renderer.drawMesh(mesh, boxMatrix);
	 * renderer.endFrame();
	 * const isDrawn = postProcess.drawScreenReflection(prepass.getLineTarget(), viewMatrix, projectionMatrix);
	 * postProcess.end(null, [0, 0, 300, 150]);
	 * if (!isDrawn || postProcess.getScreenReflectionLineStrength(floorLineId) !== 1 || postProcess.getScreenReflectionLineStrength(boxLineId) !== 0) {
	 * 	throw new Error("screen reflection is not drawn");
	 * }
	 */
	setScreenReflectionLineStrength(lineId, strength, roughness = 0) {
		this.readScreenReflectionEffect().setLineReflector(lineId, strength > 0 ? createStrengthReflector(System.Math.min(1, strength), roughness) : null);
	}

	//==============================================================================
	// 선 번호 하나의 반사 세기 반환.
	//==============================================================================
	/**
	 * @param { number } lineId - 선 번호.
	 * @returns { number } 세기 0 ~ 1. (8 비트로 담은 값, 준 적 없거나 범위 밖이면 0)
	 */
	getScreenReflectionLineStrength(lineId) {
		return this.#screenReflectionEffect !== null ? this.#screenReflectionEffect.getLineStrength(lineId) : 0;
	}

	//==============================================================================
	// 선 번호마다의 반사 세기 비우기. (모든 번호가 0 으로 돌아간다)
	//==============================================================================
	clearScreenReflectionLineStrengths() {
		if (this.#screenReflectionEffect !== null) {
			this.#screenReflectionEffect.clearLines();
		}
	}

	//==============================================================================
	// 화면 공간 반사 그리기. (지금 묶인 씬 판과 뷰포트에 섞는다, 꺼졌거나 반사하는 번호가 없으면 아무것도 하지 않는다, setScreenReflection 머리말)
	// - begin 뒤 불투명한 몸과 하늘을 다 그리고, 깊이 림과 바깥선과 비치는 것 앞에 부른다. 그리기 줄에 맡겼으면(DrawQueue3D.setPostProcess) 줄이 부른다.
	// - 지금까지 그린 씬을 읽어야 해서 멀티샘플 씬 판이면 여기서 한 번 푼다. 이어 그려도 된다.
	// - 프레임버퍼, 뷰포트, 프로그램, 버텍스 어레이, 고른 유닛, 섞기, 깊이, 면 버리기, 가위 상태는 부르기 전으로 돌린다. 유닛 0 ~ 5 의 2D 텍스처 묶음은 푼다.
	//==============================================================================
	/**
	 * @param { object | null } lineTarget - ScreenOutline.getLineTarget() 의 결과. ({ lineTexture, depthTexture, width, height }, null 이면 그리지 않고 한 번 알린다)
	 * @param { Matrix4 } viewMatrix - 선의 판을 그린 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 선의 판을 그린 투영 행렬. (원근이나 직교)
	 * @returns { boolean } 그렸으면 true.
	 */
	drawScreenReflection(lineTarget, viewMatrix, projectionMatrix) {
		if (!this.isScreenReflectionEnabled()) {
			return false;
		}
		const effect = this.readScreenReflectionEffect();
		const isReflectorFound = effect.getLineCount() > 0;
		if (lineTarget === null || lineTarget === undefined) {
			if (isReflectorFound) {
				this.warnMissingScreenReflectionTarget();
			}
			return false;
		}
		this.#isScreenReflectionDrawn = true;
		return isReflectorFound && effect.draw(lineTarget, viewMatrix, projectionMatrix, this.#sceneRenderTarget, this.#screenReflection, this.#isAlphaOutputEnabled);
	}

	//==============================================================================
	// 화면 공간 반사를 켰는데 선의 판이 없는 것 알리기. (한 번)
	//==============================================================================
	/**
	 * @private
	 */
	warnMissingScreenReflectionTarget() {
		if (this.#isScreenReflectionTargetReported) {
			return;
		}
		this.#isScreenReflectionTargetReported = true;
		System.console.warn("PostProcessStack: 화면 공간 반사를 켰지만 노멀과 깊이의 판(선의 판)이 없어 그리지 않습니다. (DrawQueue3D.setPostProcess 로 그리기 줄에 맡기거나, 선의 판을 그린 뒤 drawScreenReflection 을 부릅니다)");
	}

	//==============================================================================
	// 바깥선이 없는 장면의 노멀과 깊이 미리 그리기 반환. (선은 긋지 않는 ScreenOutline, 처음 부를 때 짓는다)
	// - 모서리 어둠과 깊이 림과 화면 공간 반사가 같이 읽는다.
	//==============================================================================
	/**
	 * @returns { ScreenOutline } 선의 판만 그리는 화면 바깥선. (beginLineIds, drawMesh, endLineIds 로 그리고 getLineTarget 을 drawAmbientOcclusion, drawDepthRim, drawScreenReflection 에 준다)
	 */
	getAmbientOcclusionPrepass() {
		if (this.#ambientOcclusionPrepass === null) {
			const prepass = new ScreenOutline(this.#webGL2RenderingContext, { colorSpace: this.#colorSpace });
			prepass.setWidth(0);
			prepass.setCrease(180, 0);
			this.#ambientOcclusionPrepass = prepass;
		}
		return this.#ambientOcclusionPrepass;
	}

	//==============================================================================
	// 모서리 어둠 셈하기. (선의 판의 노멀과 깊이로 반 해상도 GTAO → 가로 흐림 → 세로 흐림과 키우기, 꺼졌으면 null, 가벼운 방식이면 drawLightAmbientOcclusion)
	// - 선의 판을 그린 뒤, 몸을 그리기 전에 부른다. 프레임버퍼, 뷰포트, 프로그램, 버텍스 어레이, 고른 유닛은 부르기 전으로 돌린다.
	// - 결과 텍스처는 선의 판 크기의 RGBA8 이다. (r 세기를 건 보임, gba 깊이 24 비트) ToonRenderer.setAmbientOcclusionTexture 에 준다.
	// - 캡슐 가림(setCapsuleOcclusion)이 걸렸으면 키우기가 캡슐 보임을 곱하고, GTAO 를 껐으면 캡슐 보임만 쓰는 패스 하나만 그린다.
	//   캡슐은 월드 자리라 카메라 상대 렌더링이면 선의 판과 같은 렌더 원점을 준다. (viewMatrix 가 그 원점을 뺀 점을 받는 보기일 때)
	//==============================================================================
	/**
	 * @param { object } lineTarget - ScreenOutline.getLineTarget() 의 결과. ({ lineTexture, depthTexture, width, height })
	 * @param { Matrix4 } viewMatrix - 선의 판을 그린 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 선의 판을 그린 투영 행렬. (원근이나 직교)
	 * @param { Array<number> | null } [renderOrigin] - 카메라 상대 렌더링의 렌더 원점. ([x, y, z], 기본 null 이면 월드 원점, 캡슐 자리에서 뺀다, ScreenOutline.beginLineIds 와 같은 원점)
	 * @returns { WebGLTexture | null } 결과 텍스처. (꺼졌거나 판을 짓지 못했으면 null)
	 * @example <caption>렌더러로 바로 그릴 때 선의 판, 모서리 어둠, 몸 차례로</caption>
	 * import { ToonRenderer, PostProcessStack, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 300, 150, { depthBits: 24 });
	 * postProcess.setAmbientOcclusion(true);
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(3, 0.2, 3), Matrix4.createIdentity(), "#909090", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 3, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1, 1, 0.1, 20);
	 * postProcess.begin([0, 0, 0]);
	 * const prepass = postProcess.getAmbientOcclusionPrepass();
	 * if (prepass.beginLineIds(viewMatrix, projectionMatrix)) {
	 * 	prepass.drawMesh(mesh, Matrix4.createIdentity(), 1);
	 * 	prepass.endLineIds();
	 * }
	 * renderer.setAmbientOcclusionTexture(postProcess.drawAmbientOcclusion(prepass.getLineTarget(), viewMatrix, projectionMatrix));
	 * renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 * renderer.setAmbientOcclusionTexture(null);
	 * postProcess.end(null, [0, 0, 300, 150]);
	 */
	drawAmbientOcclusion(lineTarget, viewMatrix, projectionMatrix, renderOrigin = null) {
		const ambientOcclusion = this.#ambientOcclusion;
		const isCapsuleOcclusionApplied = this.isCapsuleOcclusionApplied();
		if ((!ambientOcclusion.isEnabled && !isCapsuleOcclusionApplied) || lineTarget === null) {
			return null;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const width = lineTarget.width;
		const height = lineTarget.height;
		const target = this.readAmbientOcclusionTarget(width, height, System.Math.max(1, System.Math.ceil(width * ambientOcclusion.resolutionScale)), System.Math.max(1, System.Math.ceil(height * ambientOcclusion.resolutionScale)));
		if (target === null) {
			return null;
		}
		const isLight = ambientOcclusion.isEnabled && this.#ambientOcclusionMethod === AmbientOcclusionMethod.light;
		const passes = ambientOcclusion.isEnabled && !isLight ? this.readAmbientOcclusionPasses() : null;
		let resultPass = passes !== null ? passes.upsamplePass : null;
		if (isCapsuleOcclusionApplied && !isLight) {
			resultPass = ambientOcclusion.isEnabled ? this.readCapsuleOcclusionUpsamplePass() : this.readCapsuleOcclusionPass();
		}
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		const previousViewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
		const previousVertexArray = webGL2RenderingContext.getParameter(webGL2RenderingContext.VERTEX_ARRAY_BINDING);
		const previousActiveTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE);
		const isDepthTestEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.DEPTH_TEST);
		const isBlendEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.BLEND);
		const isScissorTestEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
		const isCullFaceEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		const viewElements = viewMatrix.getElements();
		const projectionElements = projectionMatrix.getElements();
		const inverseProjectionElements = Matrix4.createInverse(projectionMatrix).getElements();
		const viewRotation = [viewElements[0], viewElements[1], viewElements[2], viewElements[4], viewElements[5], viewElements[6], viewElements[8], viewElements[9], viewElements[10]];
		const sourceScaleX = width / target.cellWidth;
		const sourceScaleY = height / target.cellHeight;
		const bindCommon = (pass, occlusionTexture) => {
			pass.useProgram();
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, lineTarget.lineTexture);
			webGL2RenderingContext.uniform1i(pass.getUniformLocation("lineTexture"), 0);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE1);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, lineTarget.depthTexture);
			webGL2RenderingContext.uniform1i(pass.getUniformLocation("depthTexture"), 1);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE2);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, occlusionTexture);
			webGL2RenderingContext.uniform1i(pass.getUniformLocation("occlusionTexture"), 2);
			webGL2RenderingContext.uniformMatrix4fv(pass.getUniformLocation("inverseProjectionMatrix"), false, inverseProjectionElements);
			webGL2RenderingContext.uniformMatrix3fv(pass.getUniformLocation("viewRotation"), false, viewRotation);
			webGL2RenderingContext.uniform2f(pass.getUniformLocation("sourceSize"), width, height);
			webGL2RenderingContext.uniform2f(pass.getUniformLocation("sourceScale"), sourceScaleX, sourceScaleY);
			webGL2RenderingContext.uniform2f(pass.getUniformLocation("occlusionSize"), target.cellWidth, target.cellHeight);
			webGL2RenderingContext.uniform1f(pass.getUniformLocation("planeTolerance"), ambientOcclusion.radius * 0.1);
		};

		// 가벼운 방식은 제 세 패스를 그린다.
		if (isLight) {
			this.drawLightAmbientOcclusion(lineTarget, target, viewMatrix, projectionMatrix, renderOrigin);
		}

		// 1. ~ 3. 은 GTAO 를 켰을 때만. (캡슐만 걸면 4. 의 캡슐 패스 하나다)
		if (passes !== null) {
			// 1. 반 해상도 GTAO. (빈 칸 유닛 2 에는 결과 판이 아닌 흐림 판을 묶어 둔다)
			// 세 패스 모두 판을 통째로 덮어쓰므로 앞에 판을 비운다. (타일 GPU 의 판 불러오기를 없앰)
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.occlusionFramebuffer);
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
			webGL2RenderingContext.viewport(0, 0, target.cellWidth, target.cellHeight);
			const occlusionPass = passes.occlusionPass;
			bindCommon(occlusionPass, target.blurTexture);
			webGL2RenderingContext.uniform4f(occlusionPass.getUniformLocation("projectionRow"), projectionElements[3], projectionElements[7], projectionElements[11], projectionElements[15]);
			webGL2RenderingContext.uniform1f(occlusionPass.getUniformLocation("isPerspective"), System.Math.abs(projectionElements[11]) > 0.5 ? 1 : 0);
			webGL2RenderingContext.uniform1f(occlusionPass.getUniformLocation("radius"), ambientOcclusion.radius);
			webGL2RenderingContext.uniform1f(occlusionPass.getUniformLocation("pixelsPerUnit"), 0.5 * System.Math.abs(projectionElements[0]) * width);
			occlusionPass.draw();

			// 2. 가로 흐림. (반 해상도, GTAO 판에서 흐림 판으로)
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.blurFramebuffer);
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
			bindCommon(passes.blurPass, target.occlusionTexture);
			webGL2RenderingContext.uniform2i(passes.blurPass.getUniformLocation("blurDirection"), 1, 0);
			passes.blurPass.draw();

			// 3. 세로 흐림. (반 해상도, 흐림 판에서 GTAO 판으로, 판 둘을 돌려 쓴다)
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.occlusionFramebuffer);
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
			bindCommon(passes.blurPass, target.blurTexture);
			webGL2RenderingContext.uniform2i(passes.blurPass.getUniformLocation("blurDirection"), 0, 1);
			passes.blurPass.draw();
		}

		// 4. 키우기. (선의 판 해상도, 세기를 건다, 캡슐 가림이 걸렸으면 캡슐 보임을 곱하고 GTAO 를 껐으면 캡슐 보임만)
		if (resultPass !== null) {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.resultFramebuffer);
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
			webGL2RenderingContext.viewport(0, 0, width, height);
			bindCommon(resultPass, target.occlusionTexture);
			if (ambientOcclusion.isEnabled) {
				webGL2RenderingContext.uniform1f(resultPass.getUniformLocation("intensity"), ambientOcclusion.intensity);
			}
			if (isCapsuleOcclusionApplied) {
				this.applyCapsuleOcclusionUniforms(resultPass, viewMatrix, renderOrigin);
			}
			resultPass.draw();
		}

		for (const unit of [2, 1, 0]) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		}
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
		webGL2RenderingContext.viewport(previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]);
		webGL2RenderingContext.useProgram(previousProgram);
		webGL2RenderingContext.bindVertexArray(previousVertexArray);
		webGL2RenderingContext.activeTexture(previousActiveTexture);
		const restoreCapability = (capability, isEnabled) => {
			if (isEnabled) {
				webGL2RenderingContext.enable(capability);
			}
		};
		restoreCapability(webGL2RenderingContext.DEPTH_TEST, isDepthTestEnabled);
		restoreCapability(webGL2RenderingContext.BLEND, isBlendEnabled);
		restoreCapability(webGL2RenderingContext.SCISSOR_TEST, isScissorTestEnabled);
		restoreCapability(webGL2RenderingContext.CULL_FACE, isCullFaceEnabled);
		return target.resultTexture;
	}

	//==============================================================================
	// 가벼운 방식 그리기. (줄인 판 GTAO → 흐림 → 키우기, drawAmbientOcclusion 이 상태를 적어 둔 뒤 부르고 뒤에 되돌린다)
	// - 투영은 원근이나 직교다. 가운데가 옮겨진 투영도 받는다.
	// - depthScale 은 투영한 깊이의 차를 월드 길이로, 다시 가장자리 문턱(반지름의 10분의 1)으로 재는 배율이다. (w 의 제곱을 곱해 쓴다)
	//==============================================================================
	/**
	 * @param { object } lineTarget - 선의 판.
	 * @param { object } target - readAmbientOcclusionTarget 의 결과.
	 * @param { Matrix4 } viewMatrix - 선의 판을 그린 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 선의 판을 그린 투영 행렬.
	 * @param { Array<number> | null } renderOrigin - 렌더 원점. (null 이면 월드 원점)
	 * @private
	 */
	drawLightAmbientOcclusion(lineTarget, target, viewMatrix, projectionMatrix, renderOrigin) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const ambientOcclusion = this.#ambientOcclusion;
		const passes = this.readLightAmbientOcclusionPasses();
		const isCapsuleOcclusionApplied = this.isCapsuleOcclusionApplied();
		const viewElements = viewMatrix.getElements();
		const projectionElements = projectionMatrix.getElements();
		const isPerspective = System.Math.abs(projectionElements[11]) > 0.5;
		const width = target.width;
		const height = target.height;
		const centerX = isPerspective ? projectionElements[8] : -projectionElements[12];
		const centerY = isPerspective ? projectionElements[9] : -projectionElements[13];
		const depthRate = System.Math.abs(projectionElements[10] * projectionElements[15] - projectionElements[14] * projectionElements[11]);
		const depthScale = 20 / System.Math.max(depthRate * ambientOcclusion.radius, 0.000001);
		// 패스마다 읽는 것만 묶고 올린다. (판을 통째로 덮어쓰므로 앞에 비운다, 타일 GPU 의 판 불러오기를 없앰)
		const beginPass = (pass, framebuffer, passWidth, passHeight) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, ZERO_CLEAR_FLOAT_VALUE);
			webGL2RenderingContext.viewport(0, 0, passWidth, passHeight);
			pass.useProgram();
			webGL2RenderingContext.uniform4f(pass.getUniformLocation("projectionDepth"), projectionElements[10], projectionElements[14], projectionElements[11], projectionElements[15]);
		};
		const bindTexture = (pass, unit, name, texture) => {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
			webGL2RenderingContext.uniform1i(pass.getUniformLocation(name), unit);
		};
		const applySurfaceUniforms = (pass) => {
			bindTexture(pass, 0, "lineTexture", lineTarget.lineTexture);
			webGL2RenderingContext.uniformMatrix3fv(pass.getUniformLocation("viewRotation"), false, [viewElements[0], viewElements[1], viewElements[2], viewElements[4], viewElements[5], viewElements[6], viewElements[8], viewElements[9], viewElements[10]]);
			webGL2RenderingContext.uniform4f(pass.getUniformLocation("viewScale"), 2 / (width * projectionElements[0]), 2 / (height * projectionElements[5]), (1 / width - 1 + centerX) / projectionElements[0], (1 / height - 1 + centerY) / projectionElements[5]);
		};

		// 1. 줄인 판 GTAO.
		const occlusionPass = passes.occlusionPass;
		beginPass(occlusionPass, target.occlusionFramebuffer, target.cellWidth, target.cellHeight);
		applySurfaceUniforms(occlusionPass);
		bindTexture(occlusionPass, 1, "depthTexture", lineTarget.depthTexture);
		webGL2RenderingContext.uniform2f(occlusionPass.getUniformLocation("sourceSize"), width, height);
		webGL2RenderingContext.uniform2f(occlusionPass.getUniformLocation("sourceScale"), width / target.cellWidth, height / target.cellHeight);
		webGL2RenderingContext.uniform1f(occlusionPass.getUniformLocation("isPerspective"), isPerspective ? 1 : 0);
		webGL2RenderingContext.uniform1f(occlusionPass.getUniformLocation("radius"), ambientOcclusion.radius);
		webGL2RenderingContext.uniform1f(occlusionPass.getUniformLocation("pixelsPerUnit"), 0.5 * System.Math.abs(projectionElements[0]) * width);
		occlusionPass.draw();

		// 2. 흐림. (GTAO 판에서 흐림 판으로)
		const blurPass = passes.blurPass;
		beginPass(blurPass, target.blurFramebuffer, target.cellWidth, target.cellHeight);
		bindTexture(blurPass, 2, "occlusionTexture", target.occlusionTexture);
		webGL2RenderingContext.uniform2f(blurPass.getUniformLocation("occlusionSize"), target.cellWidth, target.cellHeight);
		webGL2RenderingContext.uniform1f(blurPass.getUniformLocation("depthScale"), depthScale);
		blurPass.draw();

		// 3. 키우기. (선의 판 해상도, 세기를 건다, 캡슐 가림이 걸렸으면 곱한다)
		const upsamplePass = isCapsuleOcclusionApplied ? this.readLightCapsuleOcclusionUpsamplePass() : passes.upsamplePass;
		beginPass(upsamplePass, target.resultFramebuffer, width, height);
		bindTexture(upsamplePass, 1, "depthTexture", lineTarget.depthTexture);
		bindTexture(upsamplePass, 2, "occlusionTexture", target.blurTexture);
		webGL2RenderingContext.uniform2f(upsamplePass.getUniformLocation("sourceScale"), width / target.cellWidth, height / target.cellHeight);
		webGL2RenderingContext.uniform2f(upsamplePass.getUniformLocation("occlusionSize"), target.cellWidth, target.cellHeight);
		webGL2RenderingContext.uniform1f(upsamplePass.getUniformLocation("depthScale"), depthScale);
		webGL2RenderingContext.uniform1f(upsamplePass.getUniformLocation("intensity"), ambientOcclusion.intensity);
		if (isCapsuleOcclusionApplied) {
			applySurfaceUniforms(upsamplePass);
			this.applyCapsuleOcclusionUniforms(upsamplePass, viewMatrix, renderOrigin);
		}
		upsamplePass.draw();
	}

	//==============================================================================
	// 모서리 어둠 결과 텍스처 반환. (아직 셈하지 않았거나 꺼졌으면 null)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 선의 판 크기의 RGBA8. (r 세기를 건 보임, gba 깊이 24 비트)
	 */
	getAmbientOcclusionTexture() {
		const target = this.#ambientOcclusionTarget;
		return this.isAmbientOcclusionEnabled() && target !== null ? target.resultTexture : null;
	}

	//==============================================================================
	// 키우기에 캡슐 가림을 곱한 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 패스.
	 * @private
	 */
	readCapsuleOcclusionUpsamplePass() {
		if (this.#capsuleOcclusionUpsamplePass === null) {
			this.#capsuleOcclusionUpsamplePass = new FullscreenPass(this.#webGL2RenderingContext, AMBIENT_OCCLUSION_CAPSULE_UPSAMPLE_FRAGMENT_SHADER);
		}
		return this.#capsuleOcclusionUpsamplePass;
	}

	//==============================================================================
	// 가벼운 키우기에 캡슐 가림을 곱한 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 패스.
	 * @private
	 */
	readLightCapsuleOcclusionUpsamplePass() {
		if (this.#lightCapsuleOcclusionUpsamplePass === null) {
			this.#lightCapsuleOcclusionUpsamplePass = new FullscreenPass(this.#webGL2RenderingContext, AMBIENT_OCCLUSION_LIGHT_CAPSULE_UPSAMPLE_FRAGMENT_SHADER);
		}
		return this.#lightCapsuleOcclusionUpsamplePass;
	}

	//==============================================================================
	// 캡슐 가림만 쓰는 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { FullscreenPass } 패스.
	 * @private
	 */
	readCapsuleOcclusionPass() {
		if (this.#capsuleOcclusionPass === null) {
			this.#capsuleOcclusionPass = new FullscreenPass(this.#webGL2RenderingContext, AMBIENT_OCCLUSION_CAPSULE_FRAGMENT_SHADER);
		}
		return this.#capsuleOcclusionPass;
	}

	//==============================================================================
	// 캡슐 가림 유니폼 걸기. (캡슐을 렌더 원점을 빼고 보기 행렬로 옮겨 보기 공간 자리로, 쓰고 있는 프로그램에)
	// - 시작 xyz 와 w 반지름, 끝 xyz 와 w 최대 거리(주지 않았으면 반지름 x 4), 개수와 세기.
	//==============================================================================
	/**
	 * @param { FullscreenPass } pass - 캡슐 셈이 든 패스. (useProgram 한 뒤)
	 * @param { Matrix4 } viewMatrix - 선의 판을 그린 보기 행렬.
	 * @param { Array<number> | null } renderOrigin - 렌더 원점. (null 이면 월드 원점)
	 * @private
	 */
	applyCapsuleOcclusionUniforms(pass, viewMatrix, renderOrigin) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const capsuleOcclusion = this.#capsuleOcclusion;
		const elements = viewMatrix.getElements();
		const originX = renderOrigin !== null ? renderOrigin[0] : 0;
		const originY = renderOrigin !== null ? renderOrigin[1] : 0;
		const originZ = renderOrigin !== null ? renderOrigin[2] : 0;
		const startValues = CAPSULE_OCCLUSION_START_VALUES;
		const endValues = CAPSULE_OCCLUSION_END_VALUES;
		startValues.fill(0);
		endValues.fill(0);
		const writePoint = (values, offset, point) => {
			const x = point[0] - originX;
			const y = point[1] - originY;
			const z = point[2] - originZ;
			values[offset] = elements[0] * x + elements[4] * y + elements[8] * z + elements[12];
			values[offset + 1] = elements[1] * x + elements[5] * y + elements[9] * z + elements[13];
			values[offset + 2] = elements[2] * x + elements[6] * y + elements[10] * z + elements[14];
		};
		const capsuleCount = capsuleOcclusion.capsules.length;
		for (let index = 0; index < capsuleCount; index++) {
			const capsule = capsuleOcclusion.capsules[index];
			writePoint(startValues, index * 4, capsule.start);
			writePoint(endValues, index * 4, capsule.end);
			startValues[index * 4 + 3] = capsule.radius;
			endValues[index * 4 + 3] = capsuleOcclusion.maximumDistance !== null ? capsuleOcclusion.maximumDistance : capsule.radius * 4;
		}
		webGL2RenderingContext.uniform4fv(pass.getUniformLocation("capsuleStarts"), startValues);
		webGL2RenderingContext.uniform4fv(pass.getUniformLocation("capsuleEnds"), endValues);
		webGL2RenderingContext.uniform2f(pass.getUniformLocation("capsuleParameters"), capsuleCount, capsuleOcclusion.strength);
	}

	//==============================================================================
	// 모서리 어둠의 세 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { object } { occlusionPass, blurPass, upsamplePass }
	 * @private
	 */
	readAmbientOcclusionPasses() {
		if (this.#ambientOcclusionPasses === null) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			this.#ambientOcclusionPasses = {
				occlusionPass: new FullscreenPass(webGL2RenderingContext, AMBIENT_OCCLUSION_FRAGMENT_SHADER),
				blurPass: new FullscreenPass(webGL2RenderingContext, AMBIENT_OCCLUSION_BLUR_FRAGMENT_SHADER),
				upsamplePass: new FullscreenPass(webGL2RenderingContext, AMBIENT_OCCLUSION_UPSAMPLE_FRAGMENT_SHADER),
			};
		}
		return this.#ambientOcclusionPasses;
	}

	//==============================================================================
	// 가벼운 방식의 세 패스 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { object } { occlusionPass, blurPass, upsamplePass }
	 * @private
	 */
	readLightAmbientOcclusionPasses() {
		if (this.#lightAmbientOcclusionPasses === null) {
			const webGL2RenderingContext = this.#webGL2RenderingContext;
			this.#lightAmbientOcclusionPasses = {
				occlusionPass: new FullscreenPass(webGL2RenderingContext, AMBIENT_OCCLUSION_LIGHT_FRAGMENT_SHADER),
				blurPass: new FullscreenPass(webGL2RenderingContext, AMBIENT_OCCLUSION_LIGHT_BLUR_FRAGMENT_SHADER),
				upsamplePass: new FullscreenPass(webGL2RenderingContext, AMBIENT_OCCLUSION_LIGHT_UPSAMPLE_FRAGMENT_SHADER),
			};
		}
		return this.#lightAmbientOcclusionPasses;
	}

	//==============================================================================
	// 모서리 어둠 판 반환. (크기가 같으면 있던 것, 다르면 다시 짓는다, 짓지 못하면 null)
	//==============================================================================
	/**
	 * @param { number } width - 선의 판 너비.
	 * @param { number } height - 선의 판 높이.
	 * @param { number } cellWidth - 셈하는 판 너비.
	 * @param { number } cellHeight - 셈하는 판 높이.
	 * @returns { object | null } 판. (짓지 못했으면 null)
	 * @private
	 */
	readAmbientOcclusionTarget(width, height, cellWidth, cellHeight) {
		const existingTarget = this.#ambientOcclusionTarget;
		if (existingTarget !== null && existingTarget.width === width && existingTarget.height === height && existingTarget.cellWidth === cellWidth && existingTarget.cellHeight === cellHeight) {
			return existingTarget;
		}
		this.deleteAmbientOcclusionTarget();
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const previousTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D);
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		let isComplete = true;
		const createLayer = (textureWidth, textureHeight, filter) => {
			const texture = webGL2RenderingContext.createTexture();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
			webGL2RenderingContext.texStorage2D(webGL2RenderingContext.TEXTURE_2D, 1, webGL2RenderingContext.RGBA8, textureWidth, textureHeight);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, filter);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, filter);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
			const framebuffer = webGL2RenderingContext.createFramebuffer();
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
			webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
			isComplete = isComplete && webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER) === webGL2RenderingContext.FRAMEBUFFER_COMPLETE;
			return { texture: texture, framebuffer: framebuffer };
		};
		// 셈하는 두 판은 선형 거르기다. (가벼운 방식이 섞어 읽는다, 기본 방식은 칸 하나씩만 읽어 거르기와 상관없다)
		const occlusionLayer = createLayer(cellWidth, cellHeight, webGL2RenderingContext.LINEAR);
		const blurLayer = createLayer(cellWidth, cellHeight, webGL2RenderingContext.LINEAR);
		const resultLayer = createLayer(width, height, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, previousTexture);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
		this.#ambientOcclusionTarget = {
			occlusionTexture: occlusionLayer.texture, occlusionFramebuffer: occlusionLayer.framebuffer,
			blurTexture: blurLayer.texture, blurFramebuffer: blurLayer.framebuffer,
			resultTexture: resultLayer.texture, resultFramebuffer: resultLayer.framebuffer,
			width: width, height: height, cellWidth: cellWidth, cellHeight: cellHeight,
		};
		if (!isComplete) {
			this.deleteAmbientOcclusionTarget();
			return null;
		}
		return this.#ambientOcclusionTarget;
	}

	//==============================================================================
	// 모서리 어둠 판 지우기.
	//==============================================================================
	/**
	 * @private
	 */
	deleteAmbientOcclusionTarget() {
		const target = this.#ambientOcclusionTarget;
		if (target === null) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		for (const texture of [target.occlusionTexture, target.blurTexture, target.resultTexture]) {
			webGL2RenderingContext.deleteTexture(texture);
		}
		for (const framebuffer of [target.occlusionFramebuffer, target.blurFramebuffer, target.resultFramebuffer]) {
			webGL2RenderingContext.deleteFramebuffer(framebuffer);
		}
		this.#ambientOcclusionTarget = null;
	}

	//==============================================================================
	// 씬 판을 푼 뒤 멀티샘플 판을 버릴지 설정. (기본 false, RenderTarget.setMultisampleDiscardedAfterResolve 를 씬 판에 건다)
	// - true 면 end 가 멀티샘플 씬 판을 텍스처로 푼 뒤 invalidateFramebuffer 로 푼 색(과 깊이 텍스처를 쓰면 깊이)을 버린다. 다시 지은 씬 판에도 건다.
	// - 아이패드와 아이폰 사파리에서 프레임마다 수 ~ 수십 ms 가 붙은 일이 있어 기본은 꺼짐이다. 기기에서 켜고 끈 프레임 시간을 재어 이득일 때만 켠다.
	//==============================================================================
	/**
	 * @param { boolean } isDiscarded - 버리면 true.
	 * @example <caption>멀티샘플 씬 판을 푼 뒤 버리기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360, { sampleCount: 4 });
	 * postProcess.setMultisampleDiscardedAfterResolve(true);
	 * if (!postProcess.getSceneRenderTarget().isMultisampleDiscardedAfterResolve()) {
	 * 	throw new Error("scene render target does not discard");
	 * }
	 */
	setMultisampleDiscardedAfterResolve(isDiscarded) {
		this.#isMultisampleDiscardedAfterResolve = isDiscarded === true;
		this.#sceneRenderTarget.setMultisampleDiscardedAfterResolve(this.#isMultisampleDiscardedAfterResolve);
	}

	//==============================================================================
	// 씬 판을 푼 뒤 멀티샘플 판을 버리는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 버리면 true.
	 */
	isMultisampleDiscardedAfterResolve() {
		return this.#isMultisampleDiscardedAfterResolve;
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 카메라의 'Use settings from Render Pipeline Asset' 꼴)
	// - 따르는 항목: postProcessMsaaSampleCount, fxaa, ambientOcclusion, ambientOcclusionMethod, ambientOcclusionResolutionScale, depthRim (거짓이면 깊이 림을 켜도 그리지 않는다), screenSpaceReflection (거짓이면 화면 공간 반사를 켜도 그리지 않는다), screenSpaceReflectionResolutionScale, screenSpaceReflectionStepCount, bloomHighPrecision, bloomResolutionScale, bloomMaximumIterationCount, hdr, glareStreakCount, glarePassCount. 다른 항목은 무시한다.
	// - true 면 다음 begin 에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	// - hdr 은 생성 때만 읽는다. (실행 중에 바꿔도 지금 씬 판은 그대로, 다음에 짓는 후처리부터 걸린다)
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem)
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>게임이 고른 표본 수를 다시 품질 단계에 맡기기</caption>
	 * import { PostProcessStack, QualityItem } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360);
	 * postProcess.setSampleCount(4);
	 * postProcess.setQualityFollowing(QualityItem.postProcessMsaaSampleCount, true);
	 * const isFollowing = postProcess.isQualityFollowing(QualityItem.postProcessMsaaSampleCount);
	 */
	setQualityFollowing(item, isFollowing) {
		if (!QUALITY_FOLLOWING_ITEM_LIST.includes(item)) {
			return;
		}
		if (isFollowing === true) {
			this.#qualityFollowingItemSet.add(item);
			this.#appliedQualityChangeSerial = -1;
		}
		else {
			this.#qualityFollowingItemSet.delete(item);
		}
	}

	//==============================================================================
	// 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem)
	 * @returns { boolean } 따르면 true. (따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		return this.#qualityFollowingItemSet.has(item);
	}

	//==============================================================================
	// 품질 설정 따르기. (begin 이 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 건다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		if (this.#qualityFollowingItemSet.size === 0) {
			return;
		}
		const qualitySettings = readEngineQualitySettings();
		if (qualitySettings === null) {
			return;
		}
		const changeSerial = qualitySettings.getChangeSerial();
		if (changeSerial === this.#appliedQualityChangeSerial) {
			return;
		}
		this.#appliedQualityChangeSerial = changeSerial;
		this.applyQualitySettings(qualitySettings);
	}

	//==============================================================================
	// 따르는 항목에 품질 값 걸기. (생성과 followQualitySettings 가 쓴다, hdr 은 생성 때 따로 읽는다)
	//==============================================================================
	/**
	 * @param { QualitySettings } qualitySettings - 엔진의 품질 설정.
	 * @private
	 */
	applyQualitySettings(qualitySettings) {
		const qualityFollowingItemSet = this.#qualityFollowingItemSet;
		if (qualityFollowingItemSet.has(QualityItem.postProcessMsaaSampleCount)) {
			this.applySampleCount(qualitySettings.getValue(QualityItem.postProcessMsaaSampleCount));
		}
		if (qualityFollowingItemSet.has(QualityItem.fxaa)) {
			this.#isFxaaEnabled = qualitySettings.getValue(QualityItem.fxaa) === true;
		}
		const isAmbientOcclusionFollowing = qualityFollowingItemSet.has(QualityItem.ambientOcclusion);
		const isAmbientOcclusionResolutionFollowing = qualityFollowingItemSet.has(QualityItem.ambientOcclusionResolutionScale);
		if (isAmbientOcclusionFollowing || isAmbientOcclusionResolutionFollowing) {
			const ambientOcclusion = this.#ambientOcclusion;
			const isEnabled = isAmbientOcclusionFollowing ? qualitySettings.getValue(QualityItem.ambientOcclusion) === true : ambientOcclusion.isEnabled;
			const resolutionScale = isAmbientOcclusionResolutionFollowing ? System.Math.max(0.25, System.Math.min(1, qualitySettings.getValue(QualityItem.ambientOcclusionResolutionScale))) : ambientOcclusion.resolutionScale;
			this.#ambientOcclusion = { isEnabled: isEnabled, intensity: ambientOcclusion.intensity, radius: ambientOcclusion.radius, resolutionScale: resolutionScale, directLightingStrength: ambientOcclusion.directLightingStrength };
			if (isAmbientOcclusionFollowing) {
				this.#qualityAmbientOcclusion = isEnabled;
			}
		}
		if (qualityFollowingItemSet.has(QualityItem.ambientOcclusionMethod)) {
			this.#ambientOcclusionMethod = qualitySettings.getValue(QualityItem.ambientOcclusionMethod);
		}
		if (qualityFollowingItemSet.has(QualityItem.depthRim)) {
			this.#qualityDepthRim = qualitySettings.getValue(QualityItem.depthRim) === true;
		}
		if (qualityFollowingItemSet.has(QualityItem.screenSpaceReflection)) {
			this.#qualityScreenReflection = qualitySettings.getValue(QualityItem.screenSpaceReflection) === true;
		}
		this.applyScreenReflectionQuality(qualitySettings);
		if (qualityFollowingItemSet.has(QualityItem.bloomHighPrecision)) {
			this.#bloomEffect.setUseFloatColor(qualitySettings.getValue(QualityItem.bloomHighPrecision) === true && this.#useFloatColor);
		}
		if (qualityFollowingItemSet.has(QualityItem.bloomResolutionScale)) {
			this.applyBloomResolutionScale(qualitySettings.getValue(QualityItem.bloomResolutionScale));
		}
		if (qualityFollowingItemSet.has(QualityItem.bloomMaximumIterationCount)) {
			this.applyBloomMaximumIterationCount(qualitySettings.getValue(QualityItem.bloomMaximumIterationCount));
		}
		this.applyGlareQuality(qualitySettings);
	}

	//==============================================================================
	// 지금 설정이 그릴 때 쓸 프로그램을 그리지 않고 미리 짓기. (유니티 ShaderVariantCollection.WarmUp, 언리얼 PSO 미리 캐시 꼴)
	// - 처음 쓸 때 짓던 것을 앞당긴다. 품질 단계를 따르는 항목은 지금 품질 값을 먼저 건다. (begin 과 같다) 이미 지은 것과 생성 때 짓는 것(기본 합성, 블룸, 다단 블룸)은 칸에 넣지 않는다.
	//   칸: 톤매핑 곡선과 색 표에 맞는 합성(composite), FXAA(fxaa, 켰거나 후처리 뒤 그리기가 있을 때), 후처리 뒤 그리기의 옮기기(afterPostProcessCopy, FXAA 를 끄고 후처리 뒤 그리기가 있을 때),
	//   글레어 셋(glare, 블룸과 함께 켰을 때), 기본 블룸의 넓게 읽는 밝은 곳 뽑기(bloomWideBright, 블룸 해상도 배율이 반보다 작을 때), 모서리 어둠 셋(ambientOcclusion, 켰을 때, 지금 셈 방식의 것),
	//   캡슐 가림 패스(capsuleOcclusion, 캡슐 가림이 걸렸을 때, GTAO 를 켰으면 캡슐을 곱한 키우기, 껐으면 캡슐만 쓰는 패스), 깊이 림(depthRim, 켰을 때), 화면 공간 반사(screenReflection, 켰을 때, 배율이 1 보다 작으면 셋, 1 이면 둘), 재질의 텍스처를 따르는 화면 공간 반사(texturedScreenReflection, 켜고 options 로 줬을 때 같은 수), 모서리 어둠과 깊이 림과 화면 공간 반사의 미리 그리기(ambientOcclusionPrepass, GTAO 나 캡슐 가림이나 깊이 림이나 화면 공간 반사가 걸리고 options 로 줬을 때).
	// - 칸은 걸음마다 SHADER_PREWARM_FINISH_PER_STEP 개까지 그 자리에서 짓는다. (전체 화면 패스는 작아 병렬 컴파일에 맡기지 않는다) ShaderProgramPrewarmGroup 에 넣으면 그 update 의 시간 예산 안에서 짓는다.
	// - 다 짓기 전에 그려도 된다. 아직 안 지은 것은 그릴 때 짓는다. (화면은 같다) 짓다 실패한 칸은 그릴 때 다시 짓고 알린다.
	//==============================================================================
	/**
	 * @param { object } [options] - 지금 상태로는 알 수 없는 것. (기본 빈 객체)
	 * @param { boolean } [options.isAfterPostProcessDrawn] - 후처리 뒤 그리기(addAfterPostProcessPass, ToonDrawQueue 의 isDrawnAfterPostProcess)를 쓸 장면인지. (기본 false, 지금 넣어 둔 것이 있으면 참으로 본다)
	 * @param { boolean } [options.isAmbientOcclusionPrepassDrawn] - 모서리 어둠이나 깊이 림이나 화면 공간 반사를 바깥선 없이(getAmbientOcclusionPrepass) 셀 장면인지. (기본 false, ToonDrawQueue 가 setScreenOutline 없이 그것을 켜면 쓴다)
	 * @param { boolean } [options.isScreenReflectionTextured] - 금속과 거칠기 텍스처 같은 것이 있는 재질을 화면 공간 반사로 비출 장면인지. (기본 false, 켰을 때만 본다)
	 * @returns { ShaderProgramPrewarm } 미리 짓기의 진행. (isReady, wait, getProgress)
	 * @example <caption>FXAA 와 글레어를 켠 후처리를 첫 프레임 앞에 미리 짓기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 320, 180);
	 * postProcess.setFxaa(true, 0.5);
	 * postProcess.setGlare({ isEnabled: true });
	 * const prewarm = postProcess.prewarm();
	 * prewarm.wait().then(() => {
	 * 	if (!prewarm.isReady() || prewarm.getProgress() !== 1) {
	 * 		throw new Error("post process prewarm is not ready");
	 * 	}
	 * });
	 */
	prewarm(options = {}) {
		this.followQualitySettings();
		const isAfterPostProcessDrawn = options.isAfterPostProcessDrawn === true || this.#afterPostProcessPassList.length > 0;
		const unitList = [];
		const compositePassKey = this.readCompositePassKey();
		if (compositePassKey !== null && !this.#compositePassTable.has(compositePassKey)) {
			unitList.push("composite");
		}
		const isAlphaOutputEnabled = this.#isAlphaOutputEnabled;
		if ((isAlphaOutputEnabled ? this.#fxaaAlphaPass : this.#fxaaPass) === null && (this.#isFxaaEnabled || isAfterPostProcessDrawn)) {
			unitList.push("fxaa");
		}
		if ((isAlphaOutputEnabled ? this.#afterPostProcessCopyAlphaPass : this.#afterPostProcessCopyPass) === null && isAfterPostProcessDrawn && !this.#isFxaaEnabled) {
			unitList.push("afterPostProcessCopy");
		}
		if (this.#glarePasses === null && this.isGlareDrawn()) {
			unitList.push("glare");
		}
		if (this.#isBloomEnabled && this.#multiLevelBloomEffect === null && this.#bloomEffect.getResolutionScale() < BLOOM_RESOLUTION_SCALE_DEFAULT) {
			unitList.push("bloomWideBright");
		}
		const isLightAmbientOcclusion = this.#ambientOcclusionMethod === AmbientOcclusionMethod.light;
		if ((isLightAmbientOcclusion ? this.#lightAmbientOcclusionPasses : this.#ambientOcclusionPasses) === null && this.#ambientOcclusion.isEnabled) {
			unitList.push("ambientOcclusion");
		}
		const capsuleOcclusionUpsamplePass = isLightAmbientOcclusion ? this.#lightCapsuleOcclusionUpsamplePass : this.#capsuleOcclusionUpsamplePass;
		if (this.isCapsuleOcclusionApplied() && (this.#ambientOcclusion.isEnabled ? capsuleOcclusionUpsamplePass === null : this.#capsuleOcclusionPass === null)) {
			unitList.push("capsuleOcclusion");
		}
		if (this.#depthRimPass === null && this.isDepthRimEnabled()) {
			unitList.push("depthRim");
		}
		if (this.isScreenReflectionEnabled() && !this.readScreenReflectionEffect().isBuilt(this.#screenReflection.resolutionScale < 1)) {
			unitList.push("screenReflection");
		}
		if (this.isSubsurfaceScatteringEnabled() && (this.#subsurfaceScatteringPass === null || !this.#subsurfaceScatteringPass.isBuilt())) {
			unitList.push("subsurfaceScattering");
		}
		if (this.isScreenReflectionEnabled() && options.isScreenReflectionTextured === true && !this.readScreenReflectionEffect().isBuilt(this.#screenReflection.resolutionScale < 1, true)) {
			unitList.push("texturedScreenReflection");
		}
		if (this.#ambientOcclusionPrepass === null && (this.isAmbientOcclusionEnabled() || this.isDepthRimEnabled() || this.isScreenReflectionEnabled()) && options.isAmbientOcclusionPrepassDrawn === true) {
			unitList.push("ambientOcclusionPrepass");
		}
		return new ShaderProgramPrewarm((pendingUnitList) => this.advancePrewarm(pendingUnitList), unitList);
	}

	//==============================================================================
	// 이번 합성 프로그램의 표 이름. (readCompositePass 와 같은 셈, 정의가 없으면 표에 없는 기본)
	//==============================================================================
	/**
	 * @returns { string | null } 정의 묶음 이름. (기본 합성이면 null)
	 * @private
	 */
	readCompositePassKey() {
		const defineList = [];
		const toneMappingDefine = this.#useFloatColor ? TONE_MAPPING_DEFINE_TABLE[this.#toneMapping] : null;
		if (toneMappingDefine !== null) {
			defineList.push(toneMappingDefine);
		}
		if (this.isColorLookupApplied()) {
			defineList.push("TOON_COLOR_LOOKUP");
		}
		if (this.#isAlphaOutputEnabled) {
			defineList.push(ALPHA_OUTPUT_DEFINE);
		}
		return defineList.length > 0 ? defineList.join(" ") : null;
	}

	//==============================================================================
	// 미리 짓기 한 걸음. (칸을 SHADER_PREWARM_FINISH_PER_STEP 개까지 그 자리에서 짓고 뺀다)
	//==============================================================================
	/**
	 * @param { Array<string> } unitList - prewarm 이 맡긴 칸. (끝낸 것은 이 배열에서 뺀다)
	 * @returns { boolean } 모두 끝났으면 true.
	 * @private
	 */
	advancePrewarm(unitList) {
		let finishBudget = SHADER_PREWARM_FINISH_PER_STEP;
		while (finishBudget > 0 && unitList.length > 0) {
			const unit = unitList.shift();
			finishBudget -= 1;
			try {
				switch (unit) {
					case "composite": {
						this.readCompositePass();
						break;
					}
					case "fxaa": {
						this.readFxaaPass();
						break;
					}
					case "afterPostProcessCopy": {
						this.readAfterPostProcessCopyPass();
						break;
					}
					case "glare": {
						this.readGlarePasses();
						break;
					}
					case "bloomWideBright": {
						this.#bloomEffect.readWideBrightPass();
						break;
					}
					case "ambientOcclusion": {
						if (this.#ambientOcclusionMethod === AmbientOcclusionMethod.light) {
							this.readLightAmbientOcclusionPasses();
						}
						else {
							this.readAmbientOcclusionPasses();
						}
						break;
					}
					case "capsuleOcclusion": {
						if (this.#ambientOcclusion.isEnabled && this.#ambientOcclusionMethod === AmbientOcclusionMethod.light) {
							this.readLightCapsuleOcclusionUpsamplePass();
						}
						else if (this.#ambientOcclusion.isEnabled) {
							this.readCapsuleOcclusionUpsamplePass();
						}
						else {
							this.readCapsuleOcclusionPass();
						}
						break;
					}
					case "depthRim": {
						this.readDepthRimPass();
						break;
					}
					case "subsurfaceScattering": {
						if (this.#subsurfaceScatteringPass === null) {
							this.#subsurfaceScatteringPass = new SubsurfaceScatteringPass(this.#webGL2RenderingContext);
						}
						this.#subsurfaceScatteringPass.readPasses();
						break;
					}
					case "screenReflection": {
						this.readScreenReflectionEffect().readPasses(this.#screenReflection.resolutionScale < 1);
						break;
					}
					case "texturedScreenReflection": {
						this.readScreenReflectionEffect().readPasses(this.#screenReflection.resolutionScale < 1, true);
						break;
					}
					case "ambientOcclusionPrepass": {
						this.getAmbientOcclusionPrepass();
						break;
					}
					default: {
						break;
					}
				}
			}
			catch (error) {
				// 컨텍스트를 잃은 탓 같은 것은 그릴 때 다시 짓고 알린다.
			}
		}
		return unitList.length === 0;
	}

	//==============================================================================
	// 씬 렌더 타겟 반환. (다른 후처리를 끼울 때)
	//==============================================================================
	/**
	 * @returns { RenderTarget } 씬을 그리는 렌더 타겟. (해상도 배율이나 표본 수를 바꾸면 다시 지어질 수 있다)
	 * @example <caption>씬 색 텍스처를 다른 후처리에 넘기기</caption>
	 * import { PostProcessStack } from "./vanilla.js";
	 * const postProcess = new PostProcessStack(document.createElement("canvas").getContext("webgl2"), 640, 360);
	 * postProcess.begin([0, 0, 0]);
	 * const sceneRenderTarget = postProcess.getSceneRenderTarget();
	 * sceneRenderTarget.resolve();
	 * const sceneTexture = sceneRenderTarget.getColorTexture(0);
	 */
	getSceneRenderTarget() {
		return this.#sceneRenderTarget;
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	destroy() {
		this.#sceneRenderTarget.destroy();
		this.#bloomEffect.destroy();
		const multiLevelBloomEffect = this.#multiLevelBloomEffect;
		if (multiLevelBloomEffect !== null) {
			multiLevelBloomEffect.destroy();
			this.#multiLevelBloomEffect = null;
		}
		this.#compositePass.destroy();
		for (const compositePass of this.#compositePassTable.values()) {
			compositePass.destroy();
		}
		this.#compositePassTable.clear();
		this.#colorLookupTexture = null;
		if (this.#fxaaPass !== null) {
			this.#fxaaPass.destroy();
			this.#fxaaPass = null;
		}
		if (this.#fxaaAlphaPass !== null) {
			this.#fxaaAlphaPass.destroy();
			this.#fxaaAlphaPass = null;
		}
		if (this.#finishRenderTarget !== null) {
			this.#finishRenderTarget.destroy();
			this.#finishRenderTarget = null;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (this.#afterPostProcessFramebuffer !== null) {
			webGL2RenderingContext.deleteFramebuffer(this.#afterPostProcessFramebuffer);
			this.#afterPostProcessFramebuffer = null;
			this.#afterPostProcessColorTexture = null;
			this.#afterPostProcessDepthAttachment = null;
		}
		if (this.#afterPostProcessDepthRenderbuffer !== null) {
			webGL2RenderingContext.deleteRenderbuffer(this.#afterPostProcessDepthRenderbuffer);
			this.#afterPostProcessDepthRenderbuffer = null;
		}
		if (this.#afterPostProcessCopyPass !== null) {
			this.#afterPostProcessCopyPass.destroy();
			this.#afterPostProcessCopyPass = null;
		}
		if (this.#afterPostProcessCopyAlphaPass !== null) {
			this.#afterPostProcessCopyAlphaPass.destroy();
			this.#afterPostProcessCopyAlphaPass = null;
		}
		this.#afterPostProcessPassList.length = 0;
		this.deleteAmbientOcclusionTarget();
		for (const ambientOcclusionPasses of [this.#ambientOcclusionPasses, this.#lightAmbientOcclusionPasses]) {
			if (ambientOcclusionPasses !== null) {
				ambientOcclusionPasses.occlusionPass.destroy();
				ambientOcclusionPasses.blurPass.destroy();
				ambientOcclusionPasses.upsamplePass.destroy();
			}
		}
		this.#ambientOcclusionPasses = null;
		this.#lightAmbientOcclusionPasses = null;
		for (const capsuleOcclusionPass of [this.#capsuleOcclusionUpsamplePass, this.#lightCapsuleOcclusionUpsamplePass, this.#capsuleOcclusionPass]) {
			if (capsuleOcclusionPass !== null) {
				capsuleOcclusionPass.destroy();
			}
		}
		this.#capsuleOcclusionUpsamplePass = null;
		this.#lightCapsuleOcclusionUpsamplePass = null;
		this.#capsuleOcclusionPass = null;
		if (this.#depthRimPass !== null) {
			this.#depthRimPass.destroy();
			this.#depthRimPass = null;
		}
		if (this.#depthRimStrengthTexture !== null) {
			webGL2RenderingContext.deleteTexture(this.#depthRimStrengthTexture);
			this.#depthRimStrengthTexture = null;
		}
		if (this.#screenReflectionEffect !== null) {
			this.#screenReflectionEffect.destroy();
			this.#screenReflectionEffect = null;
		}
		if (this.#subsurfaceScatteringPass !== null) {
			this.#subsurfaceScatteringPass.destroy();
			this.#subsurfaceScatteringPass = null;
		}
		if (this.#ambientOcclusionPrepass !== null) {
			this.#ambientOcclusionPrepass.destroy();
			this.#ambientOcclusionPrepass = null;
		}
		this.deleteGlareTarget();
		const glarePasses = this.#glarePasses;
		if (glarePasses !== null) {
			glarePasses.extractPass.destroy();
			glarePasses.streakPass.destroy();
			glarePasses.addPass.destroy();
			this.#glarePasses = null;
		}
	}
}

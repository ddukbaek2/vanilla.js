//==============================================================================
// DepthNormals 패스와 후처리 묶음, 화면 공간 바깥선 이름 시험. (node tests/graphics3d/depthnormalspass.test.mjs)
// - 러스트 판 짝: src/graphics3d/screenoutline.rs 의 depth_normals_pass_matches_line_programs 시험과 src/graphics3d/toon/toonpostprocess.rs, toonscreenoutline.rs 의 옛 이름 예제(doctest). (같은 것을 본다)
// - 툰 셰이더가 depthNormals 패스를 내고, 그 소스가 ScreenOutline 이 짓는 선의 판 프로그램(모프면 모프 선의 판)과 글이 바이트까지 같은지 본다.
// - 옛 모듈 길(toon/toonpostprocess.js, toon/toonscreenoutline.js)의 옛 이름이 새 이름과 같은 객체인지 본다.
//==============================================================================
import { ShaderLibrary, ShaderPass } from "../../src/graphics3d/shader.js";
import "../../src/graphics3d/toon/toonrenderer.js";
import { PostProcessStack, ToneMapping, readCubeColorLookup, readStripColorLookup } from "../../src/graphics3d/postprocessstack.js";
import { ScreenOutline, OutlineWidthUnit, SCREEN_OUTLINE_MAXIMUM_LINE_ID, readJumpFloodSteps, readDepthNormalsProgramSources } from "../../src/graphics3d/screenoutline.js";
import * as oldPostProcess from "../../src/graphics3d/toon/toonpostprocess.js";
import * as oldScreenOutline from "../../src/graphics3d/toon/toonscreenoutline.js";
import { check, checkEqual, finish } from "../testcheck.mjs";

// 툰 셰이더의 depthNormals 패스.
const toonShader = ShaderLibrary.find("vanilla/toon");
check(toonShader.hasPass(ShaderPass.depthNormals), "툰 셰이더가 depthNormals 패스를 낸다");
const lineSourceList = ScreenOutline.readProgramSources(undefined, true);
const sources = toonShader.readProgramSources({ pass: ShaderPass.depthNormals });
checkEqual(sources.vertexShader, lineSourceList[0].vertexShader, "depthNormals 정점 셰이더가 선의 판 정점 셰이더와 같다");
checkEqual(sources.fragmentShader, lineSourceList[0].fragmentShader, "depthNormals 조각 셰이더가 선의 판 조각 셰이더와 같다");
checkEqual(sources.attributeLocationTable.instanceLineId, lineSourceList[9].attributeLocationTable.instanceLineId, "depthNormals 어트리뷰트 자리에 인스턴스 선 번호가 있다");
const morphSources = toonShader.readProgramSources({ pass: ShaderPass.depthNormals, isMorphed: true });
checkEqual(morphSources.vertexShader, lineSourceList[9].vertexShader, "모프 depthNormals 정점 셰이더가 모프 선의 판 정점 셰이더와 같다");
checkEqual(morphSources.fragmentShader, lineSourceList[9].fragmentShader, "모프 depthNormals 조각 셰이더가 선의 판 조각 셰이더와 같다");
// 재질 키워드와 상관없이 같은 소스다. (선의 판은 재질 값을 읽지 않는다)
checkEqual(toonShader.readProgramSources({ pass: ShaderPass.depthNormals, materialKeywordMask: 1, sceneKeywordMask: 0 }).vertexShader, sources.vertexShader, "키워드를 줄여도 depthNormals 소스가 같다");
checkEqual(readDepthNormalsProgramSources(false).vertexShader, sources.vertexShader, "readDepthNormalsProgramSources 가 셰이더의 패스 소스와 같다");
// 다른 엔진 셰이더는 아직 이 패스를 내지 않는다. (선의 판에 그리지 않는다)
const litShader = ShaderLibrary.find("vanilla/lit");
check(litShader === null || !litShader.hasPass(ShaderPass.depthNormals), "Lit 셰이더는 아직 depthNormals 패스를 내지 않는다");

// 옛 모듈 길의 옛 이름.
check(oldPostProcess.ToonPostProcess === PostProcessStack, "ToonPostProcess 가 PostProcessStack 과 같은 클래스다");
check(oldPostProcess.ToonToneMapping === ToneMapping, "ToonToneMapping 이 ToneMapping 과 같은 객체다");
check(oldPostProcess.readCubeColorLookup === readCubeColorLookup && oldPostProcess.readStripColorLookup === readStripColorLookup, "색 표 읽기 함수가 같다");
check(oldScreenOutline.ToonScreenOutline === ScreenOutline, "ToonScreenOutline 이 ScreenOutline 과 같은 클래스다");
check(oldScreenOutline.ToonOutlineWidthUnit === OutlineWidthUnit, "ToonOutlineWidthUnit 이 OutlineWidthUnit 과 같은 객체다");
checkEqual(oldScreenOutline.TOON_SCREEN_OUTLINE_MAXIMUM_LINE_ID, SCREEN_OUTLINE_MAXIMUM_LINE_ID, "선 번호 상한이 같다");
check(oldScreenOutline.readJumpFloodSteps === readJumpFloodSteps, "점프 플러딩 걸음 함수가 같다");
finish("depthnormalspass");

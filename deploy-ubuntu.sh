#!/usr/bin/env bash
# =============================================================================
# Ubuntu/Linux Deployment Script v1.0 - OPTIMIZED FOR LINUX
# Clean, simple, no Cygwin dependencies
# =============================================================================

set -euo pipefail
IFS=$'\n\t'

# =============================================================================
# TIMING SETUP
# =============================================================================
START_TIME=$(date +%s)
START_TIME_FORMATTED=$(date '+%Y-%m-%d %H:%M:%S')

# =============================================================================
# CONFIGURATION - LINUX PATHS
# =============================================================================

PROJECT_DIR="${DEPLOY_PROJECT_DIR:-$HOME/Projects/Payroll-NodeJs}"
BUILD_DIR="$PROJECT_DIR/build"
OUTPUT_DIR="$PROJECT_DIR/public/min.js"
PACKAGE_JSON="$PROJECT_DIR/package.json"

# AWS Configuration
S3_BUCKET="${S3_BUCKET:-employee-certificates-webpayrollsolutions-central}"
S3_PREFIX="static/min.js"
CLOUDFRONT_DIST_ID="${CLOUDFRONT_DIST_ID:-E2FVQEZRP01HIX}"
AWS_REGION="${AWS_REGION:-eu-central-1}"
CDN_URL="https://cdn.webpayrollsolutions.com"

# EC2 Configuration
EC2_KEY="$HOME/.ssh/Payroll_NodeJS_Server_Frankfurt.pem"
EC2_USER_HOST="ubuntu@18.199.180.229"
REMOTE_DIR="~/Payroll-NodeJs"
EXCLUDES_FILE="$PROJECT_DIR/rsync-excludes.txt"
# Shared by the mandatory dry-run and the actual transfer; preserve --delete.
RSYNC_OPTIONS=(--delete --info=progress2
    "--exclude-from=$EXCLUDES_FILE"
    -e "ssh -i $EC2_KEY -o StrictHostKeyChecking=no")

# Build Configuration
OBF_ENV="${OBF_ENV:-prod}"
SKIP_OBFUSCATION="${SKIP_OBFUSCATION:-false}"
UPLOAD_TO_CDN="${UPLOAD_TO_CDN:-true}"
APP_VERSION=""
DEPLOYMENT_PHASE="Phase 1"
DEPLOY_ACTION="${DEPLOY_ACTION:-}"
DEPLOY_ACTION_WAS_PROVIDED="false"
[[ -n "$DEPLOY_ACTION" ]] && DEPLOY_ACTION_WAS_PROVIDED="true"
CONFIRM_PRODUCTION_DEPLOY="${CONFIRM_PRODUCTION_DEPLOY:-}"
INITIAL_HEAD=""
INITIAL_VERSION=""
BUILD_STARTED="false"
PRODUCTION_OPERATION_STARTED="false"
CLEANUP_DONE="false"
RELEASE_BRANCH=""
PREPARE_COMMIT_CREATED="false"

# Disk & Swap
DISK_THRESHOLD=500
SWAP_SIZE="4G"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
PURPLE='\033[0;35m'
CYAN='\033[0;36m'
NC='\033[0m'

# Counters
TOTAL_FILES_EXPECTED=0
TOTAL_FILES_CREATED=0
TOTAL_FILES_FAILED=0
declare -a FAILED_FILES=()

# =============================================================================
# UTILITY FUNCTIONS
# =============================================================================

log_info() {
    echo -e "${BLUE}ℹ️  $1${NC}"
}

log_success() {
    echo -e "${GREEN}✅ $1${NC}"
}

log_warning() {
    echo -e "${YELLOW}⚠️  $1${NC}"
}

log_error() {
    echo -e "${RED}❌ $1${NC}"
}

log_step() {
    echo -e "${PURPLE}👉 $1${NC}"
}

log_phase() {
    echo -e "${CYAN}🚀 $1${NC}"
}

format_duration() {
    local seconds=$1
    local hours=$((seconds / 3600))
    local minutes=$(((seconds % 3600) / 60))
    local secs=$((seconds % 60))
    
    if [ $hours -gt 0 ]; then
        printf "%dh %dm %ds" $hours $minutes $secs
    elif [ $minutes -gt 0 ]; then
        printf "%dm %ds" $minutes $secs
    else
        printf "%ds" $secs
    fi
}

check_command() {
    if ! command -v "$1" &> /dev/null; then
        log_error "$1 not found. Please install it first."
        exit 1
    fi
}

exclude_file_has_exact_line() {
    local expected="$1"
    local line
    while IFS= read -r line || [[ -n "$line" ]]; do
        line=${line%$'\r'}
        [[ "$line" == "$expected" ]] && return 0
    done < "$EXCLUDES_FILE"
    return 1
}

cleanup_deploy_build() {
    if [[ "$DEPLOY_ACTION" != "deploy" || "$BUILD_STARTED" != "true" || "$CLEANUP_DONE" == "true" ]]; then
        return 0
    fi

    CLEANUP_DONE="true"
    log_info "Restoring deploy-mode generated artifacts to $INITIAL_HEAD..."
    git restore --source "$INITIAL_HEAD" --worktree -- build public/min.js

    while IFS= read -r -d '' generated_file; do
        rm -f -- "$generated_file"
    done < <(
        git ls-files --others --exclude-standard -z -- build public/min.js
        git ls-files --others --ignored --exclude-standard -z -- build public/min.js
    )

    find "$BUILD_DIR" -depth -type d -empty -delete 2>/dev/null || true
    find "$OUTPUT_DIR" -depth -type d -empty -delete 2>/dev/null || true
}

rollback_failed_prepare() {
    if [[ "$DEPLOY_ACTION" != "prepare" || -z "$INITIAL_HEAD" || -z "$RELEASE_BRANCH" || "$PREPARE_COMMIT_CREATED" == "true" ]]; then
        return 0
    fi

    log_info "Rolling back failed pre-commit release preparation..."
    git restore --source "$INITIAL_HEAD" --staged --worktree -- package.json build public/min.js
    while IFS= read -r -d '' generated_file; do
        rm -f -- "$generated_file"
    done < <(
        git ls-files --others --exclude-standard -z -- build public/min.js
        git ls-files --others --ignored --exclude-standard -z -- build public/min.js
    )
    find "$BUILD_DIR" "$OUTPUT_DIR" -depth -type d -empty -delete 2>/dev/null || true
    git switch main
    git branch -d "$RELEASE_BRANCH"
    RELEASE_BRANCH=""
}

handle_exit() {
    local exit_code=$?
    trap - EXIT
    cleanup_deploy_build || true
    rollback_failed_prepare || true
    if [[ $exit_code -ne 0 ]]; then
        if [[ "$DEPLOY_ACTION" == "prepare" ]]; then
            log_error "RELEASE PREPARATION FAILED"
        elif [[ "$PRODUCTION_OPERATION_STARTED" == "true" ]]; then
            log_error "DEPLOYMENT FAILED — REVIEW S3/EC2/PM2 STATE"
        else
            log_error "DEPLOYMENT ABORTED BEFORE PRODUCTION CHANGES"
        fi
    fi
    exit "$exit_code"
}

trap handle_exit EXIT

select_deploy_action() {
    if [[ -z "$DEPLOY_ACTION" ]]; then
        echo "Choose deployment workflow:"
        echo "  1) Prepare release"
        echo "  2) Deploy merged release"
        echo "  3) Exit"
        echo ""
        read -r -p "Choice [3]: " action_choice
        action_choice=${action_choice:-3}
        case "$action_choice" in
            1) DEPLOY_ACTION="prepare" ;;
            2) DEPLOY_ACTION="deploy" ;;
            3) log_info "No action selected."; exit 0 ;;
            *) log_error "Invalid menu choice."; exit 1 ;;
        esac
    fi

    case "$DEPLOY_ACTION" in
        prepare|deploy) ;;
        *) log_error "Invalid DEPLOY_ACTION. Supported values: prepare, deploy, or empty for the menu."; exit 1 ;;
    esac
}

immutable_git_preflight() {
    local current_branch local_head remote_head divergence

    current_branch=$(git branch --show-current)
    if [[ "$current_branch" != "main" ]]; then
        log_error "Both workflows must start from main; current branch is $current_branch."
        return 1
    fi

    git fetch origin main

    if [[ -n "$(git status --porcelain)" ]]; then
        log_error "Working tree/index must be clean and contain no untracked files."
        git status --short
        return 1
    fi

    local_head=$(git rev-parse HEAD)
    remote_head=$(git rev-parse origin/main)
    divergence=$(git rev-list --left-right --count main...origin/main)
    if [[ "$local_head" != "$remote_head" || "$divergence" != $'0\t0' ]]; then
        log_error "main must be fully synchronized with origin/main (divergence: $divergence)."
        return 1
    fi

    INITIAL_HEAD="$local_head"
    INITIAL_VERSION=$(node -p "require('./package.json').version")
    log_success "Immutable Git preflight passed at $INITIAL_HEAD"
}

verify_prepare_git_identity() {
    local git_user_name git_user_email
    git_user_name=$(git config user.name || true)
    git_user_email=$(git config user.email || true)
    if [[ -z "$git_user_name" || -z "$git_user_email" ]]; then
        log_error "Prepare release requires configured Git user.name and user.email."
        return 1
    fi
    log_success "Git commit identity is configured."
}

exact_head_main_ci_guard() {
    command -v gh >/dev/null || { log_error "GitHub CLI is required for exact-head CI verification."; return 1; }
    local run_id validate_result
    run_id=$(gh run list --repo ThanasisGal/Payroll-NodeJs --branch main --event push --limit 50 \
        --json databaseId,headSha,event,status,conclusion \
        --jq ".[] | select(.headSha == \"$INITIAL_HEAD\" and .event == \"push\" and .status == \"completed\" and .conclusion == \"success\") | .databaseId" | head -n 1)
    [[ -n "$run_id" ]] || { log_error "No successful exact-head main push CI exists."; return 1; }
    validate_result=$(gh run view "$run_id" --repo ThanasisGal/Payroll-NodeJs --json jobs \
        --jq '.jobs[] | select(.name == "validate" and .status == "completed" and .conclusion == "success") | .databaseId')
    [[ -n "$validate_result" ]] || { log_error "Exact-head validate did not pass."; return 1; }
}

deployment_source_symlink_guard() {
    node "$PROJECT_DIR/scripts/deployment/rsyncSafety.js" source "$PROJECT_DIR" "$EXCLUDES_FILE"
}

deployment_rsync_pre_mutation_guard() {
    node "$PROJECT_DIR/scripts/deployment/rsyncSafety.js" plan "$PROJECT_DIR" "$EXCLUDES_FILE" -- -az "${RSYNC_OPTIONS[@]}" \
        "$PROJECT_DIR/" "$EC2_USER_HOST:$REMOTE_DIR/"
}

candidate_production_readiness_guard() {
    node "$PROJECT_DIR/scripts/deployment/productionCandidateReadiness.js" \
        --project-dir "$PROJECT_DIR" --expected-head "$INITIAL_HEAD" \
        --ssh-host "$EC2_USER_HOST" --ssh-key "$EC2_KEY"
}

remote_apply_flags_disabled_guard() {
    log_info "Verifying remote linked repo-transfer apply flags are disabled..."
    ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" bash <<'FLAGS_GUARD'
        set -euo pipefail
        cd ~/Payroll-NodeJs

        node <<'NODE'
require('dotenv').config({ override: false });
const flagNames = ['ALLOW_REPO_TRANSFER_APPLY', 'ALLOW_PRODUCTION_REPO_TRANSFER_APPLY'];
const enabled = flagNames.some(name => String(process.env[name] || '').trim().toLowerCase() === 'true');
if (enabled) {
    console.error('REMOTE APPLY FLAGS GUARD FAILED');
    process.exit(1);
}
NODE

        if pm2 describe payroll >/dev/null 2>&1; then
            PM2_JSON="$(pm2 jlist)" node <<'NODE'
const processInfo = JSON.parse(process.env.PM2_JSON).find(item => item.name === 'payroll');
const env = processInfo?.pm2_env || {};
const unsafe = ['ALLOW_REPO_TRANSFER_APPLY', 'ALLOW_PRODUCTION_REPO_TRANSFER_APPLY']
    .some(key => String(env[key] || '').trim().toLowerCase() === 'true');
if (unsafe) {
    console.error('REMOTE APPLY FLAGS GUARD FAILED');
    process.exit(1);
}
NODE
        fi
        echo 'REMOTE APPLY FLAGS DISABLED'
FLAGS_GUARD
}

remote_runtime_apply_disabled_guard() {
    log_info "Verifying linked repo-transfer runtime service after rsync..."
    ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" bash <<'RUNTIME_GUARD'
        set -euo pipefail
        cd ~/Payroll-NodeJs

        SERVICE_FILE='server/services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyRuntimeGuardService.js'
        if [[ ! -f "$SERVICE_FILE" ]]; then
            echo 'APPLY RUNTIME GUARD FAILED'
            exit 1
        fi

        node <<'NODE'
require('dotenv').config({ override: false });
const { getWeeklyRepoTransferApplyRuntimeState } = require('./server/services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyRuntimeGuardService');
const state = getWeeklyRepoTransferApplyRuntimeState(process.env);
if (state.enabled !== false || state.code !== 'APPLY_RUNTIME_DISABLED') {
    console.error('APPLY RUNTIME GUARD FAILED');
    process.exit(1);
}
NODE

        if pm2 describe payroll >/dev/null 2>&1; then
            PM2_JSON="$(pm2 jlist)" node <<'NODE'
const processInfo = JSON.parse(process.env.PM2_JSON).find(item => item.name === 'payroll');
const env = processInfo?.pm2_env || {};
const unsafe = ['ALLOW_REPO_TRANSFER_APPLY', 'ALLOW_PRODUCTION_REPO_TRANSFER_APPLY']
    .some(key => String(env[key] || '').trim().toLowerCase() === 'true');
if (unsafe) {
    console.error('APPLY RUNTIME GUARD FAILED');
    process.exit(1);
}
NODE
        fi
        echo 'APPLY RUNTIME DISABLED'
RUNTIME_GUARD
}

get_file_size() {
    stat -c%s "$1" 2>/dev/null || echo "0"
}

select_deploy_action

# =============================================================================
# SYSTEM INFO
# =============================================================================

echo ""
echo "=========================================="
echo "🖥️  SYSTEM INFORMATION"
echo "=========================================="
echo "OS:             Linux/Ubuntu"
echo "Project Dir:    $PROJECT_DIR"
echo "EC2 Key:        $EC2_KEY"
echo "User:            $(whoami)"
echo "Hostname:       $(hostname)"
echo "=========================================="
echo ""

# =============================================================================
# PREREQUISITES CHECK
# =============================================================================

log_info "Checking prerequisites..."

if [[ !  -d "$PROJECT_DIR" ]]; then
    log_error "Directory $PROJECT_DIR not found."
    log_info "💡 Please adjust PROJECT_DIR in the script"
    exit 1
fi

[[ "$PROJECT_DIR" == /* ]] || { log_error "DEPLOY_PROJECT_DIR must be absolute."; exit 1; }
cd "$PROJECT_DIR" || exit 1
[[ "$(pwd -P)" == "$(git rev-parse --show-toplevel)" ]] || {
    log_error "DEPLOY_PROJECT_DIR must identify the repository root."; exit 1;
}

check_command "node"
check_command "npm"
check_command "git"
if [[ "$DEPLOY_ACTION" == "prepare" ]]; then
    check_command "gh"
fi

immutable_git_preflight
deployment_source_symlink_guard
if [[ "$DEPLOY_ACTION" == "deploy" ]]; then
    exact_head_main_ci_guard
fi

# Check npm packages
if !  npm list -g terser &>/dev/null; then
    log_warning "Terser not installed globally. Installing..."
    npm install -g terser
fi

if [[ "$SKIP_OBFUSCATION" == "false" ]] && !  npm list -g javascript-obfuscator &>/dev/null; then
    log_warning "javascript-obfuscator not installed. Installing..."
    npm install -g javascript-obfuscator@latest
fi

log_success "All prerequisites met."

# =============================================================================
# DISK SPACE CHECK
# =============================================================================

log_info "Checking disk space..."
AVAILABLE_DISK=$(df --output=avail / | tail -n 1 | tr -d ' ')
if (( AVAILABLE_DISK < DISK_THRESHOLD * 1024 )); then
    log_error "Not enough disk space:  ${AVAILABLE_DISK} KB available, ${DISK_THRESHOLD} MB required."
    exit 1
fi
log_success "Disk space OK ($(( AVAILABLE_DISK / 1024 )) MB available)"

# =============================================================================
# GIT STATUS
# =============================================================================

log_info "Current Git status:"
git status --short

# =============================================================================
# BUILD FUNCTIONS
# =============================================================================

minify_file() {
    local input="$1"
    local output="$2"
    local is_module="${3:-false}"
    
    mkdir -p "$(dirname "$output")"
    
    log_step "Minifying:   ${input#"$PROJECT_DIR/"}"
    
    local original_size=$(get_file_size "$input")
    
    local compress_opts="passes=2,drop_console=false,drop_debugger=true,unsafe=false,unsafe_comps=false,unsafe_Function=false,unsafe_math=false,unsafe_symbols=false,unsafe_methods=false,unsafe_proto=false,unsafe_regexp=false,unsafe_undefined=false"
    local mangle_opts="reserved=['require','exports','module','define','Decimal','Swal','\$','jQuery','loadEfories','makeListItem','renderList','executeSearch','updateList','updateName']"
    
    local module_flag=""
    if [[ "$is_module" == "true" ]]; then
        module_flag="--module"
        log_info "  → ES6 Module mode"
    fi
    
    # Direct terser command - works perfectly on Linux!
    if terser "$input" \
        --compress "$compress_opts" \
        --mangle "$mangle_opts" \
        --ecma 2017 \
        --keep-classnames \
        --keep-fnames \
        $module_flag \
        --output "$output" 2>/dev/null; then
        
        local minified_size=$(get_file_size "$output")
        
        if [[ $minified_size -gt 0 ]]; then
            local reduction=0
            if [[ $original_size -gt 0 ]]; then
                reduction=$(( 100 - (minified_size * 100 / original_size) ))
            fi
            log_success "  → $(basename "$output") (${reduction}% smaller:   $original_size → $minified_size bytes)"
        else
            log_warning "  ✗ Empty output, using original"
            cp "$input" "$output"
            local file_size=$(get_file_size "$output")
            log_success "  → $(basename "$output") (original:   $file_size bytes)"
        fi
    else
        log_warning "  ✗ Minification failed, using original"
        cp "$input" "$output"
        local file_size=$(get_file_size "$output")
        log_success "  → $(basename "$output") (original:  $file_size bytes)"
    fi
    
    return 0
}

obfuscate_file() {
    local input="$1"
    local output="$2"
    
    if [[ "$SKIP_OBFUSCATION" == "true" ]]; then
        cp "$input" "$output"
        return 0
    fi
    
    mkdir -p "$(dirname "$output")"
    
    local input_size=$(get_file_size "$input")
    
    if [[ $input_size -eq 0 ]]; then
        log_error "Input file is empty, skipping obfuscation"
        return 1
    fi
    
    local base_name="${input##*/}"
    base_name="${base_name%.min.js}"
    base_name="${base_name%.js}"
    local id_prefix="__${base_name}__"
    
    log_step "Obfuscating (CSP-safe):  ${input#"$PROJECT_DIR/"}"
    
    declare -a obf_args=(
        --compact true
        --simplify false
        --identifier-names-generator mangled-shuffled
        --seed "$APP_VERSION"
        --identifiers-prefix "$id_prefix"
        --rename-globals false
        --string-array false
        --split-strings false
        --control-flow-flattening false
        --dead-code-injection false
        --debug-protection false
        --self-defending false
        --disable-console-output false
        --unicode-escape-sequence false
        --transform-object-keys false
        --reserved-names '^\$|^jQuery$|^document$|^window$|^console$|^navigator$|^Decimal$|^Swal$|^require$|^exports$|^module$|^define$|^loadEfories$|^makeListItem$|^renderList$|^executeSearch$|^updateList$|^updateName$'
        --target browser
    )
    
    if [[ "$OBF_ENV" == "dev" ]]; then
        obf_args+=(--source-map true)
    fi
    
    if !   javascript-obfuscator "$input" \
        --output "$output" \
        "${obf_args[@]}" 2>/dev/null; then
        log_error "Obfuscation failed:   $input"
        log_warning "Using minified file without obfuscation"
        cp "$input" "$output"
        return 0
    fi
    
    local output_size=$(get_file_size "$output")
    
    if [[ $output_size -eq 0 ]]; then
        log_error "  ✗ Obfuscation produced EMPTY file!"
        log_warning "  → Using minified file instead"
        cp "$input" "$output"
        output_size=$(get_file_size "$output")
    fi
    
    log_success "  → Obfuscated (CSP-safe, ${output_size} bytes)"
    
    return 0
}

process_file() {
    local source_path="$1"
    local is_module="${2:-false}"
    
    local rel_path="${source_path#public/js/}"
    local base_name="${rel_path%.js}"
    local minified="$BUILD_DIR/${base_name}.min.js"
    local final_output="$OUTPUT_DIR/${base_name}.js"
    
    echo ""
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${YELLOW}🔍 Processing:   $(basename "$source_path")${NC}"
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${BLUE}  Source:       ${source_path}${NC}"
    echo -e "${BLUE}  rel_path:     ${rel_path}${NC}"
    echo -e "${BLUE}  base_name:    ${base_name}${NC}"
    echo -e "${BLUE}  final_output: ${final_output#$PROJECT_DIR/}${NC}"
    echo -e "${BLUE}  is_module:    ${is_module}${NC}"
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    
    local output_dir
    output_dir="$(dirname "$final_output")"
    
    mkdir -p "$output_dir"
    
    if [[ !   -d "$output_dir" ]]; then
        log_error "Failed to create directory:  $output_dir"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$source_path (directory creation failed)")
        return 1
    fi
    
    if !   minify_file "$source_path" "$minified" "$is_module"; then
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$source_path (minification failed)")
        return 1
    fi
    
    if [[ !   -f "$minified" ]]; then
        log_error "Minified file not created:  $minified"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$source_path (minified file missing)")
        return 1
    fi
    
    local minified_size=$(get_file_size "$minified")
    if [[ $minified_size -eq 0 ]]; then
        log_error "Minified file is EMPTY:  $minified"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$source_path (minified file empty)")
        return 1
    fi

    if [[ "$is_module" == "true" || "$SKIP_OBFUSCATION" == "true" ]]; then
        cp "$minified" "$final_output"
        log_info "  → Module preserved (no obfuscation)"
    else
        local base_only
        base_only="$(basename "$base_name")"
        local safe_tmp_in="$BUILD_DIR/__obf_${base_only}_in.js"

        cp "$minified" "$safe_tmp_in"

        if obfuscate_file "$safe_tmp_in" "$final_output"; then
            rm -f "$safe_tmp_in"
            log_info "  → Minified + Obfuscated"
        else
            rm -f "$safe_tmp_in"
            TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
            FAILED_FILES+=("$source_path (obfuscation failed)")
            return 1
        fi
    fi
    
    if [[ -f "$final_output" ]]; then
        local file_size=$(get_file_size "$final_output")
        
        if [[ $file_size -eq 0 ]]; then
            log_error "  ✗ File created but is EMPTY!"
            TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
            FAILED_FILES+=("$source_path (empty file)")
            return 1
        fi
        
        echo -e "${GREEN}  ✅ SUCCESS:  ${final_output#$PROJECT_DIR/}${NC}"
        echo -e "${GREEN}     Size:  ${file_size} bytes${NC}"
        TOTAL_FILES_CREATED=$((TOTAL_FILES_CREATED + 1))
        log_success "  ✓ File verified and ready"
    else
        echo -e "${RED}  ❌ FAILED:  File not created${NC}"
        log_error "  ✗ File creation failed!"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$source_path (file not found)")
        return 1
    fi
    
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
}

# =============================================================================
# FILE LISTS - PHASE 1
# =============================================================================

declare -a modules=(
    "public/js/app.js"
    "public/js/dropdown-item.js"
    "public/js/dropdownManager.js"
    "public/js/efkaDropdownChain.js"
    "public/js/epa_step1.js"
    "public/js/epa_step2.js"
    "public/js/epa_step3.js"
    "public/js/geoDropdownChain.js"
    "public/js/searchableSelect.js"
    "public/js/symbaseisDropdownChain.js"
    "public/js/symbaseisDropdownChain3-multi.js"
    "public/js/symbaseisDropdownChain3.js"
    "public/js/ts-inline-summary.js"
    "public/js/profTrainingDropdownChain.js"
    "public/js/common/dependentSelectToggle.js"
    "public/js/common/initTomDropdown.js"
    "public/js/companies/genikastoixeia/initDoyDropdowns.js"
    "public/js/companies/genikastoixeia/initKadDropdowns.js"
    "public/js/companies/genikastoixeia/initNomikesMorfesDropdowns.js"
    "public/js/companies/genikastoixeia/initPararthmataEfkaDropdowns.js"
    "public/js/companies/genikastoixeia/initTameiaDropdowns.js"
    "public/js/ergazomenoi/genika/addStoixeiaSymbaseon.js"
    "public/js/ergazomenoi/genika/editStoixeiaSymbaseon.js"
    "public/js/ergazomenoi/genika/reCalcApodoxes.js"
    "public/js/ergazomenoi/programmata/initYpokatasthmataDropdowns.js"
    "public/js/modules/apodoxesCalculations.js"
    "public/js/utils/formatNumber.js"
    "public/js/ergazomenoi/genika/updateLinkFromTomDropdown.js"
)

declare -a utils=(
    "public/js/utils/miscProgs.js"
    "public/js/utils/tree.js"
)

declare -a dates=(
    "public/js/dates/convertDateToISO.js"
    "public/js/dates/convertStringtoDate.js"
    "public/js/dates/getFieldsDate.js"
    "public/js/dates/loadDropdown_Periods.js"
    "public/js/dates/loadDropdown_Xrhseis.js"
)

declare -a common_files=(
    "public/js/common/adjustFontSizeToFit.js"
    "public/js/common/amka_validation.js"
    "public/js/common/anoigmaNeasXrhshs.js"
    "public/js/common/blockInvalidClick.js"
    "public/js/common/changeInputTypeFile.js"
    "public/js/common/changeFontSizeSelectDropdownMenu.js"
    "public/js/common/checkAfm.js"
    "public/js/common/checkAmka.js"
    "public/js/common/checkHlikia.js"
    "public/js/common/checkScreenAnalysis.js"
    "public/js/common/clearableInputs.js"
    "public/js/common/clearImage.js"
    "public/js/common/clearSection.js"
    "public/js/common/clearSelectsSymbaseon.js"
    "public/js/common/convertNumbers.js"
    "public/js/common/countdown.js"
    "public/js/common/createNavTree.js"
    "public/js/common/csrfFetchPatch.js"
    "public/js/common/deviceSwitcher.js"
    "public/js/common/expandIcons.js"
    "public/js/common/formatDates.js"
    "public/js/common/formatNumbers_2dec.js"
    "public/js/common/formatTimes.js"
    "public/js/common/getAppDate.js"
    "public/js/common/getCompanyDescription.js"
    "public/js/common/getFieldValues.js"
    "public/js/common/getFocusNumberFields.js"
    "public/js/common/getPeriod.js"
    "public/js/common/getUser.js"
    "public/js/common/getUserRole.js"
    "public/js/common/getXrhsh.js"
    "public/js/common/heartbeat.js"
    "public/js/common/hideTooltips.js"
    "public/js/common/ibanChecker.js"
    "public/js/common/input_auto_select.js"
    "public/js/common/kathestos_apasxolhshs_fulltime_sync.js"
    "public/js/common/logger.js"
    "public/js/common/makeMoreSpaceInMenuElements.js"
    "public/js/common/modal.js"
    "public/js/common/moveByEnter.js"
    "public/js/common/multipleChoicesDropdowns.js"
    "public/js/common/navTabs.js"
    "public/js/common/num2words.js"
    "public/js/common/putFieldValues.js"
    "public/js/common/readAndPreviewImage.js"
    "public/js/common/removeGreekAccentsAndToUpper.js"
    "public/js/common/scrollToTop.js"
    "public/js/common/searchFormSubmit.js"
    "public/js/common/sectionsVisible.js"
    "public/js/common/formLayout.js"
    "public/js/common/selectUnselectAndChangeButtonTextContent.js"
    "public/js/common/setupTabKeyNavigation.js"
    "public/js/common/sessionRefresh.js"
    "public/js/common/showModal.js"
    "public/js/common/sidebar.js"
    "public/js/common/sortTable.js"
    "public/js/common/toggleLabel.js"
    "public/js/common/toggleLabelErgazomenon.js"
    "public/js/common/toggleLabelKrathseon.js"
    "public/js/common/toggleLabelSymbaseis.js"
    "public/js/common/tooltips.js"
    "public/js/common/tooltipsForButtons.js"
    "public/js/common/totalPercentChecker.js"
    "public/js/common/companiesAnenerghFilter.js"
    "public/js/common/ergazomenoiAnenerghToggle.js"
)

declare -a admin_files=(
    "public/js/admin/userPrivilegesManagement.js"
    "public/js/admin/disconnectUsers.js"
    "public/js/admin/userPasswordFields.js"
)

declare -a companies=(
    "public/js/companies/genikastoixeia/addFixedDetailsLayout.js"
    "public/js/companies/genikastoixeia/dropdownsValue.js"
    "public/js/companies/genikastoixeia/getFieldValues.js"
    "public/js/companies/genikastoixeia/loadDropdowns_add.js"
    "public/js/companies/genikastoixeia/loadDropdowns_edit.js"
    "public/js/companies/genikastoixeia/loadLoipaPedia.js"
    "public/js/companies/genikastoixeia/loadMultipleUsers.js"
    "public/js/companies/genikastoixeia/putFieldValues_Company.js"
    "public/js/companies/genikastoixeia/selectRowInTable.js"
    "public/js/companies/ypokatasthmata/getFieldValues.js"
    "public/js/companies/ypokatasthmata/loadDropdowns_add.js"
    "public/js/companies/ypokatasthmata/loadDropdowns_edit.js"
    "public/js/companies/ypokatasthmata/putFieldValues.js"
    "public/js/companies/ypokatasthmata/selectRowInTable.js"
    "public/js/companies/nomimoiekprosopoi/getFieldValues.js"
    "public/js/companies/nomimoiekprosopoi/loadDropdowns_add.js"
    "public/js/companies/nomimoiekprosopoi/loadDropdowns_edit.js"
    "public/js/companies/nomimoiekprosopoi/putFieldValues.js"
    "public/js/companies/nomimoiekprosopoi/selectRowInTable.js"
    "public/js/companies/antistoixiseis/fillValuesWithZeroes.js"
    "public/js/companies/antistoixiseis/getFieldValues.js"
    "public/js/companies/antistoixiseis/nestingTables.js"
    "public/js/companies/antistoixiseis/putFieldValues.js"
    "public/js/companies/antistoixiseis/selectRowInTable.js"
    "public/js/companies/antistoixiseis/selectRowsInNestedTable.js"
    "public/js/companies/passwords/getFieldValues.js"
    "public/js/companies/passwords/putFieldValues.js"
    "public/js/companies/passwords/selectRowInTable.js"
    "public/js/companies/trapezes/getFieldValues.js"
    "public/js/companies/trapezes/loadMultiFieldsToHiddenInputs.js"
    "public/js/companies/trapezes/putFieldValues.js"
    "public/js/companies/trapezes/selectRowInTable.js"
)

declare -a symbaseis=(
    "public/js/symbaseis/symbaseis/getFieldValues.js"
    "public/js/symbaseis/symbaseis/putFieldValues.js"
    "public/js/symbaseis/symbaseis/selectRowInTable.js"
    "public/js/symbaseis/kathgories/getFieldValues.js"
    "public/js/symbaseis/kathgories/putFieldValues.js"
    "public/js/symbaseis/kathgories/selectRowInTable.js"
    "public/js/symbaseis/kathgories/symbaseis_kathgories.js"
    "public/js/symbaseis/eidikothtes/getFieldValues.js"
    "public/js/symbaseis/eidikothtes/putFieldValues.js"
    "public/js/symbaseis/eidikothtes/selectRowInTable.js"
    "public/js/symbaseis/eidikothtes/symbaseis_kathgories_eidikothtes.js"
    "public/js/symbaseis/stoixeiaSymbaseon/getFieldValues.js"
    "public/js/symbaseis/stoixeiaSymbaseon/loadDropdowns_StoixeiaSymbaseon.js"
    "public/js/symbaseis/stoixeiaSymbaseon/putFieldValues.js"
    "public/js/symbaseis/stoixeiaSymbaseon/selectRowInTable.js"
    "public/js/symbaseis/stoixeiaSymbaseon/stoixeia_list.js"
    "public/js/symbaseis/ypologismoiKlimakion/addStoixeiaSymbaseon.js"
    "public/js/symbaseis/ypologismoiKlimakion/clearSelects.js"
    "public/js/symbaseis/ypologismoiKlimakion/emfanish.js"
    "public/js/symbaseis/ypologismoiKlimakion/enhmerosh.js"
    "public/js/symbaseis/ypologismoiKlimakion/enhmeroshKlimakion.js"
    "public/js/symbaseis/ypologismoiKlimakion/externalRowTrash.js"
    "public/js/symbaseis/ypologismoiKlimakion/loadDropdowns_ypologismoi.js"
    "public/js/symbaseis/ypologismoiKlimakion/stoixeia_list_multi.js"
    "public/js/symbaseis/ypologismoiKlimakion/ypologismos.js"
)

declare -a ergazomenoi=(
    "public/js/ergazomenoi/genika/employmentProfileUi.js"
    "public/js/ergazomenoi/genika/employeeDraftSave.js"
    "public/js/ergazomenoi/genika/employeeAddPresentation.js"
    "public/js/ergazomenoi/genika/employeeTableReturnState.js"
    "public/js/ergazomenoi/genika/allodapoiPdfViewer.js"
    "public/js/ergazomenoi/genika/anhlikoiPdfViewer.js"
    "public/js/ergazomenoi/genika/symbashDaneismoyPdfViewer.js"
    "public/js/ergazomenoi/genika/erganiRestSubmissionUi.js"
    "public/js/ergazomenoi/genika/employeeHistoryGuidedResolution.js"
    "public/js/ergazomenoi/genika/getFieldValues.js"
    "public/js/ergazomenoi/genika/employeeApprovedHistoryAtomicSaveUi.js"
    "public/js/ergazomenoi/genika/putFieldValues.js"
    "public/js/ergazomenoi/genika/selectRowInTable.js"
    "public/js/ergazomenoi/genika/loadDataFromEfka.js"
    "public/js/ergazomenoi/genika/putInputValuesToHiddenValues.js"
    "public/js/ergazomenoi/genika/calcProyphresia.js"
    "public/js/ergazomenoi/genika/toggleDisabledSelectViaCheckbox.js"
    "public/js/ergazomenoi/genika/toggleDisabledInputViaCheckbox.js"
    "public/js/ergazomenoi/genika/fillLabelFromInput.js"
    "public/js/ergazomenoi/genika/dailyRestValidation.js"
    "public/js/ergazomenoi/genika/date_sync_add.js"
    "public/js/ergazomenoi/genika/date_sync_edit.js"
    "public/js/ergazomenoi/genika/checkHmeromhniaAllaghsSymbashs.js"
    "public/js/ergazomenoi/genika/getDaysFromDate.js"
    "public/js/ergazomenoi/genika/selectRepo.js"
    "public/js/ergazomenoi/genika/checkAmaTameioy.js"
    "public/js/ergazomenoi/genika/editKrathseisTomTrash.js"
    "public/js/ergazomenoi/genika/calcChildren.js"
    "public/js/ergazomenoi/genika/autoLoadTaxScale.js"
    "public/js/ergazomenoi/genika/autoCalculateEndDate.js"
    "public/js/ergazomenoi/genika/calcOresApasxolhshs.js"
    "public/js/ergazomenoi/genika/clearableInputs.js"
    "public/js/ergazomenoi/genika/epidothseis_auto_clear.js"
    "public/js/ergazomenoi/genika/dokimastikhPeriodos_Blur.js"
    "public/js/ergazomenoi/genika/pdf_Upload_Modal.js"
    "public/js/ergazomenoi/genika/pdfPreviewModule.js"
    "public/js/ergazomenoi/genika/logos_peratoshs.js"
    "public/js/ergazomenoi/programmata/erganiFormsSwal.js"
    "public/js/ergazomenoi/programmata/downloadScheduleButton.js"
    "public/js/ergazomenoi/programmata/downloadCardsButton.js"
    "public/js/ergazomenoi/programmata/updateBorrowedDeclaredSchedules.js"
    "public/js/ergazomenoi/programmata/updateBorrowedDigitalCards.js"
    "public/js/ergazomenoi/programmata/calcApasxolhseisPeriodoy.js"
    "public/js/ergazomenoi/programmata/employmentLoanTransfer.js"
    "public/js/ergazomenoi/programmata/employmentReviewGuidance.js"
    "public/js/ergazomenoi/programmata/employmentReviewGuidanceUi.js"
    "public/js/ergazomenoi/programmata/employmentReviewPerformance.js"
    "public/js/ergazomenoi/programmata/employmentReviewNumbers.js"
    "public/js/ergazomenoi/programmata/wtoDailySubmissionRevisionUi.js"
    "public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js"
    "public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.orphanQualityCheck.js"
    "public/js/ergazomenoi/programmata/accountingControlResult.js"
    "public/js/ergazomenoi/programmata/katastashElegxouApologistikouPinaka.js"
    "public/js/ergazomenoi/programmata/ektyposhOristikouApologistikouPinaka.js"
    "public/js/ergazomenoi/programmata/sendApologistikoButton.js"
    "public/js/ergazomenoi/programmata/wtoOvertime.js"
    "public/js/ergazomenoi/programmata/wtoLeave.js"
    "public/js/ergazomenoi/genika/employeeHistoryFieldLabels.js"
    "public/js/ergazomenoi/genika/employeeHistoryReconstructionPreview.js"
    "public/js/ergazomenoi/genika/employeeHistoryAutomaticSettlementPreview.js"
    "public/js/ergazomenoi/genika/istorikoTable.js"
    "public/js/ergazomenoi/genika/alles_parathrhseis.js"
)

declare -a krathseis_files=(
    "public/js/Krathseis/nestingTables.js"
    "public/js/Krathseis/selectRowInTable.js"
    "public/js/Krathseis/selectRowsInNestedTable.js"
)

declare -a kinhseis=(
    "public/js/kinhseis/typoiApodoxon/001.js"
    "public/js/kinhseis/ypologismoi/001.js"
    "public/js/kinhseis/ypologismoi/axiaKrathseon.js"
    "public/js/kinhseis/ypologismoi/fillFieldsKinhseon.js"
    "public/js/kinhseis/ypologismoi/klimakiaForoy.js"
    "public/js/kinhseis/apasxolhseis/buttonPermissions.js"
    "public/js/kinhseis/apasxolhseis/allaghReadonlyFields.js"
    "public/js/kinhseis/apasxolhseis/loadDropdowns.js"
    "public/js/kinhseis/apasxolhseis/apasxolhseis.js"
    "public/js/kinhseis/apasxolhseis/toggleLabelKinhseis.js"
    "public/js/kinhseis/apasxolhseis/toggleLabelKinhseon_Astheneies.js"
    "public/js/kinhseis/apasxolhseis/updateLabelFromHidden.js"
    "public/js/kinhseis/apasxolhseis/clearFormFields.js"
    "public/js/kinhseis/apasxolhseis/loadKrathseis.js"
    "public/js/kinhseis/apasxolhseis/astheneies.js"
    "public/js/kinhseis/apasxolhseis/ypologismoiForoy.js"
    "public/js/kinhseis/apasxolhseis/adeies.js"
    "public/js/kinhseis/apasxolhseis/putFieldValues.js"
    "public/js/kinhseis/apasxolhseis/payrollPhasesPanel.js"
)

declare -a no_obfuscate=(
#    "public/js/ergazomenoi/genika/updateLinkFromTomDropdown.js"
)

# =============================================================================
# VERSION MANAGEMENT
# =============================================================================

log_info "=========================================="
log_info "📦 VERSION MANAGEMENT"
log_info "=========================================="
echo ""

if [[ !   -f "$PACKAGE_JSON" ]]; then
    log_error "package.json not found!"
    exit 1
fi

increment_patch() {
    local version=$1
    local array=($(echo "$version" | tr '.' '\n'))
    array[2]=$((array[2]+1))
    echo "${array[0]}.${array[1]}.${array[2]}"
}

increment_minor() {
    local version=$1
    local array=($(echo "$version" | tr '.' '\n'))
    array[1]=$((array[1]+1))
    array[2]=0
    echo "${array[0]}.${array[1]}.${array[2]}"
}

increment_major() {
    local version=$1
    local array=($(echo "$version" | tr '.' '\n'))
    array[0]=$((array[0]+1))
    array[1]=0
    array[2]=0
    echo "${array[0]}.${array[1]}.${array[2]}"
}

CURRENT_VERSION=$(grep '"version"' "$PACKAGE_JSON" | head -1 | sed 's/.*"version":  *"\([^"]*\)".*/\1/')
echo -e "${PURPLE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${YELLOW}📦 Current version:   ${GREEN}$CURRENT_VERSION${NC}"
echo -e "${PURPLE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""

if [[ "$DEPLOY_ACTION" == "prepare" ]]; then
    verify_prepare_git_identity
    PATCH_VERSION=$(increment_patch "$CURRENT_VERSION")
    MINOR_VERSION=$(increment_minor "$CURRENT_VERSION")
    MAJOR_VERSION=$(increment_major "$CURRENT_VERSION")

    echo "Select version bump type:"
    echo ""
    echo -e "  ${GREEN}1)${NC} Patch (bug fix / optimization)	$CURRENT_VERSION → ${GREEN}$PATCH_VERSION${NC}"
    echo -e "  ${BLUE}2)${NC} Minor (new feature)				$CURRENT_VERSION → ${BLUE}$MINOR_VERSION${NC}"
    echo -e "  ${RED}3)${NC} Major (breaking change)			$CURRENT_VERSION → ${RED}$MAJOR_VERSION${NC}"
    echo -e "  ${YELLOW}4)${NC} Skip (keep current version)		$CURRENT_VERSION → ${YELLOW}$CURRENT_VERSION${NC}"
    echo ""

    read -r -p "Choice [1]:   " BUMP_CHOICE
    BUMP_CHOICE=${BUMP_CHOICE:-1}

    case "$BUMP_CHOICE" in
        1) NEW_VERSION="$PATCH_VERSION"; BUMP_TYPE="Patch" ;;
        2) NEW_VERSION="$MINOR_VERSION"; BUMP_TYPE="Minor" ;;
        3) NEW_VERSION="$MAJOR_VERSION"; BUMP_TYPE="Major" ;;
        4)
            read -r -p "Skip version bump and keep cache-busting version $CURRENT_VERSION? Type yes to confirm: " SKIP_CONFIRMATION
            if [[ "$SKIP_CONFIRMATION" != "yes" ]]; then
                log_error "Skip version bump was not confirmed."
                exit 1
            fi
            NEW_VERSION="$CURRENT_VERSION"
            BUMP_TYPE="Skip"
            log_warning "Keeping current version: $CURRENT_VERSION"
            ;;
        *) log_error "Invalid version choice."; exit 1 ;;
    esac

    OLD_VERSION="$CURRENT_VERSION"
    RELEASE_BRANCH="release/prod-${NEW_VERSION}-$(date '+%Y%m%d%H%M%S')"
    if git show-ref --verify --quiet "refs/heads/$RELEASE_BRANCH" || git ls-remote --exit-code --heads origin "$RELEASE_BRANCH" &>/dev/null; then
        log_error "Release branch already exists: $RELEASE_BRANCH"
        exit 1
    fi
    git switch -c "$RELEASE_BRANCH"

    if [[ "$NEW_VERSION" != "$CURRENT_VERSION" ]]; then
        sed -i "s/\"version\": *\"$CURRENT_VERSION\"/\"version\": \"$NEW_VERSION\"/" "$PACKAGE_JSON"
        echo ""
        echo -e "${PURPLE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
        echo -e "${GREEN}✅ Version updated: $CURRENT_VERSION → $NEW_VERSION ($BUMP_TYPE)${NC}"
        echo -e "${PURPLE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    fi
    APP_VERSION="$NEW_VERSION"
    log_info "OLD_VERSION=$OLD_VERSION"
    log_info "NEW_VERSION=$NEW_VERSION"
    log_info "RELEASE_BRANCH=$RELEASE_BRANCH"
else
    DEPLOY_VERSION="$CURRENT_VERSION"
    APP_VERSION="$DEPLOY_VERSION"
    log_info "DEPLOY MERGED RELEASE: Git mutation disabled"
    log_info "Deploying already merged version: ${DEPLOY_VERSION}"

    if ! exclude_file_has_exact_line '.env' \
        || ! exclude_file_has_exact_line '.env.production' \
        || ! exclude_file_has_exact_line '*.test.js'; then
        log_error "rsync-excludes.txt must contain the required environment and test-file exclusions."
        exit 1
    fi

    for protected_path in '.env.*' '*.pem' '*.key' 'node_modules' 'uploads' 'logs' 'tmp' '[Bb]ackups' '.git'; do
        exclude_file_has_exact_line "$protected_path" || {
            log_error "Required runtime/secret exclusion is missing: $protected_path"; exit 1;
        }
    done

    log_warning "Active users should complete/save their work before deployment."
    if [[ "$DEPLOY_ACTION_WAS_PROVIDED" == "true" ]]; then
        if [[ "$CONFIRM_PRODUCTION_DEPLOY" != "yes" ]]; then
            log_error "Non-interactive deploy requires CONFIRM_PRODUCTION_DEPLOY=yes."
            exit 1
        fi
    else
        read -r -p "Proceed with production deployment? [yes/NO] " PRODUCTION_CONFIRMATION
        if [[ "$PRODUCTION_CONFIRMATION" != "yes" ]]; then
            log_error "Production deployment was not confirmed."
            exit 1
        fi
    fi

    check_command "ssh"
    if [[ ! -f "$EC2_KEY" ]]; then
        log_error "EC2 key not found: $EC2_KEY"
        exit 1
    fi
    KEY_PERMS=$(stat -c "%a" "$EC2_KEY" 2>/dev/null)
    if [[ "$KEY_PERMS" != "600" ]] && [[ "$KEY_PERMS" != "400" ]]; then
        log_warning "Fixing EC2 key permissions..."
        chmod 600 "$EC2_KEY"
        log_success "Key permissions set to 600"
    fi

    # Read-only guard before the local production rebuild and any production operation.
    remote_apply_flags_disabled_guard
fi

echo ""

# =============================================================================
# CLEANUP
# =============================================================================

BUILD_STARTED="true"
log_info "Cleaning build directories..."
rm -rf "$BUILD_DIR"
rm -rf "$OUTPUT_DIR"
mkdir -p "$BUILD_DIR"
mkdir -p "$OUTPUT_DIR"
log_success "Cleanup complete."

# =============================================================================
# BUILD PROCESS
# =============================================================================

BUILD_START=$(date +%s)

echo ""
echo "=========================================="
echo "🚀 BUILD PROCESS STARTING - $DEPLOYMENT_PHASE"
echo "=========================================="
echo "Start Time:      $START_TIME_FORMATTED"
echo "Environment:    $OBF_ENV"
echo "Obfuscation:    $([ "$SKIP_OBFUSCATION" == "true" ] && echo "DISABLED" || echo "ENABLED")"
echo "CDN Upload:     $([ "$UPLOAD_TO_CDN" == "true" ] && echo "ENABLED" || echo "DISABLED")"
echo "Version:        $APP_VERSION"
echo "Phase:          $DEPLOYMENT_PHASE (Core files only)"
echo "Files:           ~$((${#modules[@]} + ${#utils[@]} + ${#dates[@]} + ${#common_files[@]} + ${#admin_files[@]} + ${#companies[@]} + ${#symbaseis[@]} + ${#ergazomenoi[@]} + ${#krathseis_files[@]} + ${#kinhseis[@]} + ${#no_obfuscate[@]})) files"
echo "=========================================="
echo ""

TOTAL_FILES_EXPECTED=$((${#modules[@]} + ${#utils[@]} + ${#dates[@]} + ${#common_files[@]} + ${#admin_files[@]} + ${#companies[@]} + ${#symbaseis[@]} + ${#ergazomenoi[@]} + ${#krathseis_files[@]} + ${#kinhseis[@]}))
PROCESSED=0

PHASE1_START=$(date +%s)
log_phase "PHASE 1.1: Building ES6 Modules (${#modules[@]} files)..."
echo ""

for file in "${modules[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" true
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

PHASE1_END=$(date +%s)
PHASE1_DURATION=$((PHASE1_END - PHASE1_START))
log_success "Phase 1.1 complete in $(format_duration $PHASE1_DURATION)"
echo ""

PHASE2_START=$(date +%s)
log_phase "PHASE 1.2: Building utility files (${#utils[@]} files)..."
echo ""

for file in "${utils[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

PHASE2_END=$(date +%s)
PHASE2_DURATION=$((PHASE2_END - PHASE2_START))
log_success "Phase 1.2 complete in $(format_duration $PHASE2_DURATION)"
echo ""

PHASE3_START=$(date +%s)
log_phase "PHASE 1.3: Building common files (${#common_files[@]} files)..."
echo ""

for file in "${common_files[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

PHASE3_END=$(date +%s)
PHASE3_DURATION=$((PHASE3_END - PHASE3_START))
log_success "Phase 1.3 complete in $(format_duration $PHASE3_DURATION)"
echo ""

ADMIN_PHASE_START=$(date +%s)
log_phase "PHASE 1.ADMIN: Building admin files (${#admin_files[@]} files)..."
echo ""

for file in "${admin_files[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

ADMIN_PHASE_END=$(date +%s)
ADMIN_PHASE_DURATION=$((ADMIN_PHASE_END - ADMIN_PHASE_START))
log_success "Phase 1.ADMIN complete in $(format_duration $ADMIN_PHASE_DURATION)"
echo ""

PHASE4_START=$(date +%s)
log_phase "PHASE 1.4: Building date files (${#dates[@]} files)..."
echo ""

for file in "${dates[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

PHASE4_END=$(date +%s)
PHASE4_DURATION=$((PHASE4_END - PHASE4_START))
log_success "Phase 1.4 complete in $(format_duration $PHASE4_DURATION)"
echo ""

PHASE5_START=$(date +%s)
log_phase "PHASE 1.5: Building company files (${#companies[@]} files)..."
echo ""

for file in "${companies[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

PHASE5_END=$(date +%s)
PHASE5_DURATION=$((PHASE5_END - PHASE5_START))
log_success "Phase 1.5 complete in $(format_duration $PHASE5_DURATION)"
echo ""

PHASE6_START=$(date +%s)
log_phase "PHASE 1.6: Building symbaseis files (${#symbaseis[@]} files)..."
echo ""

for file in "${symbaseis[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

PHASE6_END=$(date +%s)
PHASE6_DURATION=$((PHASE6_END - PHASE6_START))
log_success "Phase 1.6 complete in $(format_duration $PHASE6_DURATION)"
echo ""

PHASE7_START=$(date +%s)
log_phase "PHASE 1.7: Building ergazomenoi files (${#ergazomenoi[@]} files)..."
echo ""

for file in "${ergazomenoi[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

PHASE7_END=$(date +%s)
PHASE7_DURATION=$((PHASE7_END - PHASE7_START))
log_success "Phase 1.7 complete in $(format_duration $PHASE7_DURATION)"
echo ""

KRATHSEIS_PHASE_START=$(date +%s)
log_phase "PHASE 1.KRATHSEIS: Building krathseis files (${#krathseis_files[@]} files)..."
echo ""

for file in "${krathseis_files[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

KRATHSEIS_PHASE_END=$(date +%s)
KRATHSEIS_PHASE_DURATION=$((KRATHSEIS_PHASE_END - KRATHSEIS_PHASE_START))
log_success "Phase 1.KRATHSEIS complete in $(format_duration $KRATHSEIS_PHASE_DURATION)"
echo ""

PHASE8_START=$(date +%s)
log_phase "PHASE 1.8: Building kinhseis files (${#kinhseis[@]} files)..."
echo ""

# Προσωρινά disable obfuscation για αυτά τα files
ORIGINAL_SKIP_OBFUSCATION="$SKIP_OBFUSCATION"
export SKIP_OBFUSCATION="true"

for file in "${no_obfuscate[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

# Restore original setting
export SKIP_OBFUSCATION="$ORIGINAL_SKIP_OBFUSCATION"

PHASE8_END=$(date +%s)
PHASE8_DURATION=$((PHASE8_END - PHASE8_START))
log_success "Phase 1.8 complete in $(format_duration $PHASE8_DURATION)"
echo ""

PHASE9_START=$(date +%s)
log_phase "PHASE 1.9: Building utility files (${#kinhseis[@]} files)..."
echo ""

for file in "${kinhseis[@]}"; do
    if [[ -f "$file" ]]; then
        PROCESSED=$((PROCESSED + 1))
        echo "[$PROCESSED/$TOTAL_FILES_EXPECTED]"
        process_file "$file" false
    else
        log_warning "File not found: $file"
        TOTAL_FILES_FAILED=$((TOTAL_FILES_FAILED + 1))
        FAILED_FILES+=("$file (source not found)")
    fi
done

PHASE9_END=$(date +%s)
PHASE9_DURATION=$((PHASE9_END - PHASE9_START))
log_success "Phase 1.9 complete in $(format_duration $PHASE9_DURATION)"
echo ""

BUILD_END=$(date +%s)
BUILD_DURATION=$((BUILD_END - BUILD_START))

# =============================================================================
# REPLACE CDN PATHS (PRODUCTION ONLY)
# =============================================================================

if [[ "$OBF_ENV" == "prod" ]]; then
    log_info "Replacing import paths with CDN URLs..."
    
    CDN_BASE="https://cdn.webpayrollsolutions.com/static/min.js"
    
    find "$OUTPUT_DIR" -type f -name "*.js" !  -name "*.map" -exec sed -i \
        -e "s|from '../dropdown-item\.js'|from '${CDN_BASE}/dropdown-item.js'|g" \
        -e "s|from './dropdown-item\.js'|from '${CDN_BASE}/dropdown-item.js'|g" \
        -e "s|from '/static/js/dropdown-item\.js'|from '${CDN_BASE}/dropdown-item.js'|g" \
        -e "s|from '../dropdownManager\.js'|from '${CDN_BASE}/dropdownManager.js'|g" \
        -e "s|from './dropdownManager\.js'|from '${CDN_BASE}/dropdownManager.js'|g" \
        -e "s|from '/static/js/dropdownManager\.js'|from '${CDN_BASE}/dropdownManager.js'|g" \
        {} +
    
    log_success "CDN paths replaced successfully"
    log_info "CDN Base URL: $CDN_BASE"
else
    log_info "Development mode - keeping relative import paths"
fi

echo ""
echo "=========================================="
echo "📊 BUILD SUMMARY"
echo "=========================================="
echo -e "${BLUE}Expected:   $TOTAL_FILES_EXPECTED files${NC}"
echo -e "${GREEN}Created:   $TOTAL_FILES_CREATED files${NC}"
echo -e "${RED}Failed:    $TOTAL_FILES_FAILED files${NC}"
echo "Duration:  $(format_duration $BUILD_DURATION)"
echo ""

if [[ $TOTAL_FILES_FAILED -gt 0 ]]; then
    echo -e "${RED}⚠️  FAILED FILES:${NC}"
    for failed in "${FAILED_FILES[@]}"; do
        echo -e "${RED}  ✗ $failed${NC}"
    done
    echo ""
fi

log_success "Build process complete!"
echo ""

# =============================================================================
# MODE BOUNDARY: PREPARE RELEASE OR DEPLOY MERGED RELEASE
# =============================================================================

if [[ "$DEPLOY_ACTION" == "prepare" ]]; then
    git diff --check -- . ':(exclude)build/**' ':(exclude)public/min.js/**'

    unexpected_changes=()
    while IFS= read -r changed_path; do
        case "$changed_path" in
            package.json|build|build/*|public/min.js|public/min.js/*) ;;
            *) unexpected_changes+=("$changed_path") ;;
        esac
    done < <(git status --porcelain=v1 | sed -E 's/^.. //; s/.* -> //')

    if (( ${#unexpected_changes[@]} > 0 )); then
        log_error "Prepare release changed files outside package.json, build, and public/min.js:"
        printf '  %s\n' "${unexpected_changes[@]}"
        exit 1
    fi

    git status --short
    git add -- package.json
    git add -f -- build
    git add -f -- public/min.js
    staged_scope_invalid="false"
    while IFS= read -r staged_path; do
        case "$staged_path" in
            package.json|build/*|public/min.js/*) ;;
            *) staged_scope_invalid="true"; log_error "Unexpected staged path: $staged_path" ;;
        esac
    done < <(git diff --cached --name-only)
    if [[ "$staged_scope_invalid" == "true" ]]; then
        log_error "Release staged scope must contain only package.json, build, and public/min.js artifacts."
        exit 1
    fi
    git diff --cached --check -- . ':(exclude)build/**' ':(exclude)public/min.js/**'
    if git diff --cached --quiet; then
        log_error "Release preparation produced no scoped changes to commit."
        exit 1
    fi

    RELEASE_TITLE="🚀 Deploy prod build - ${NEW_VERSION} (Phase 1)"
    git commit -m "$RELEASE_TITLE"
    PREPARE_COMMIT_CREATED="true"
    git push -u origin "$RELEASE_BRANCH"

    RELEASE_PR_BODY=$(mktemp)
    cat > "$RELEASE_PR_BODY" <<EOF
## Release preparation

- Previous version: \`$OLD_VERSION\`
- New version: \`$NEW_VERSION\`
- Exact base SHA: \`$INITIAL_HEAD\`
- Release branch: \`$RELEASE_BRANCH\`
- Production build artifacts generated: \`build\` and \`public/min.js\`

No production deployment was performed. No S3/CDN, EC2, PM2, or DNS operation was executed.

Actual deployment must occur only after CI and merge through **Deploy merged release**.
EOF
    gh pr create --repo ThanasisGal/Payroll-NodeJs --base main --head "$RELEASE_BRANCH" --draft --title "$RELEASE_TITLE" --body-file "$RELEASE_PR_BODY"
    rm -f "$RELEASE_PR_BODY"

    trap - EXIT
    log_success "RELEASE PREPARED — REVIEW AND MERGE THE DRAFT PR BEFORE DEPLOYMENT"
    log_success "RELEASE PREPARED — NO PRODUCTION DEPLOYMENT PERFORMED"
    exit 0
fi

if ! git diff --exit-code -- build public/min.js; then
    log_error "DEPLOY ABORTED — REBUILT ARTIFACTS DIFFER FROM MERGED RELEASE"
    exit 1
fi

if [[ -n "$(git ls-files --others --exclude-standard -- build public/min.js)" || -n "$(git ls-files --others --ignored --exclude-standard -- build public/min.js)" ]]; then
    log_error "DEPLOY ABORTED — REBUILT ARTIFACTS DIFFER FROM MERGED RELEASE"
    exit 1
fi

if [[ "$(git rev-parse HEAD)" != "$INITIAL_HEAD" || "$(node -p "require('./package.json').version")" != "$INITIAL_VERSION" ]]; then
    log_error "Deploy mode changed HEAD or package version."
    exit 1
fi

# Candidate code, runtime, flags, audit storage and population must pass before
# the first S3/CDN, permission, swap, rsync or PM2 mutation. Post-sync gates stay.
candidate_production_readiness_guard
check_command "rsync"
check_command "aws"
# Mandatory read-only plan before the first S3/CDN or EC2 mutation.
deployment_rsync_pre_mutation_guard

if [[ "$OBF_ENV" == "prod" && "$UPLOAD_TO_CDN" != "true" ]]; then
    log_error "DEPLOYMENT ABORTED — PRODUCTION CDN UPLOAD IS REQUIRED"
    exit 1
fi

log_info "Running AWS pre-flight checks..."
if aws sts get-caller-identity &>/dev/null; then
    CALLER_INFO=$(aws sts get-caller-identity --output json 2>/dev/null)
    USER_ARN=$(echo "$CALLER_INFO" | grep -o '"Arn": *"[^"]*"' | cut -d'"' -f4)
    log_success "AWS Credentials OK: $USER_ARN"
else
    log_error "DEPLOYMENT ABORTED — PRODUCTION CDN UPLOAD IS REQUIRED"
    exit 1
fi

if [[ "$UPLOAD_TO_CDN" == "true" ]]; then
    if aws s3 ls "s3://$S3_BUCKET/" --region "$AWS_REGION" &>/dev/null; then
        log_success "S3 bucket accessible: $S3_BUCKET"
    else
        log_error "DEPLOYMENT ABORTED — PRODUCTION CDN UPLOAD IS REQUIRED"
        exit 1
    fi
    log_info "Checking CloudFront distribution: $CLOUDFRONT_DIST_ID"
    aws cloudfront get-distribution --id "$CLOUDFRONT_DIST_ID" --region us-east-1 &>/dev/null 2>&1 \
        && log_success "CloudFront distribution accessible" \
        || log_warning "CloudFront distribution not accessible (invalidation will be skipped)"
fi

PRODUCTION_OPERATION_STARTED="true"

# =============================================================================
# UPLOAD TO S3/CLOUDFRONT
# =============================================================================

if [[ "$UPLOAD_TO_CDN" == "true" && "$OBF_ENV" == "prod" ]]; then
    UPLOAD_START=$(date +%s)
    
    echo ""
    echo "=========================================="
    echo "☁️  UPLOADING TO CDN"
    echo "=========================================="
    
    log_info "Uploading to S3: s3://$S3_BUCKET/$S3_PREFIX/"
    
    FILES_TO_UPLOAD=$(find "$OUTPUT_DIR" -type f -name "*.js" !  -name "*.map" | wc -l)
    log_info "Files to upload: $FILES_TO_UPLOAD"
    echo ""
    
    aws s3 sync "$OUTPUT_DIR/" "s3://$S3_BUCKET/$S3_PREFIX/" \
        --region "$AWS_REGION" \
        --content-type "application/javascript; charset=utf-8" \
        --cache-control "public, max-age=31536000, immutable" \
        --metadata "version=$APP_VERSION,phase=$DEPLOYMENT_PHASE" \
        --exclude "*.map" \
        --delete \
        || {
            log_error "S3 upload failed!"
            exit 1
        }
    
    log_success "Uploaded to S3"
    echo ""
    
    log_info "Verifying S3 upload..."
    FILES_IN_S3=$(aws s3 ls "s3://$S3_BUCKET/$S3_PREFIX/" --recursive --region "$AWS_REGION" 2>/dev/null | grep "\.js$" | grep -v "\.map$" | wc -l || echo "0")
    log_info "Files in S3: $FILES_IN_S3"
    
    echo ""
    echo -e "${YELLOW}🎯 Verifying critical files in S3:${NC}"
    
    declare -a S3_CHECK_FILES=(
        "dropdown-item.js"
        "app.js"
        "dropdownManager.js"
        "searchableSelect.js"
        "modules/apodoxesCalculations.js"
    )
    
    S3_CRITICAL_MISSING=0
    for cfile in "${S3_CHECK_FILES[@]}"; do
        if aws s3 ls "s3://$S3_BUCKET/$S3_PREFIX/$cfile" --region "$AWS_REGION" &>/dev/null 2>&1; then
            echo -e "${GREEN}  ✓ $cfile${NC}"
        else
            echo -e "${RED}  ✗ $cfile MISSING FROM S3${NC}"
            S3_CRITICAL_MISSING=$((S3_CRITICAL_MISSING + 1))
        fi
    done
    
    if [[ $S3_CRITICAL_MISSING -gt 0 ]]; then
        log_warning "$S3_CRITICAL_MISSING critical file(s) missing from S3 (may take time to propagate)"
    else
        log_success "All critical files verified in S3!"
    fi
    
    echo ""
    
    if [[ "$OBF_ENV" == "dev" ]]; then
        log_info "Uploading source maps..."
        aws s3 sync "$OUTPUT_DIR/" "s3://$S3_BUCKET/$S3_PREFIX/" \
            --region "$AWS_REGION" \
            --content-type "application/json" \
            --cache-control "no-cache" \
            --include "*.map" \
            --delete
    fi
    
    log_info "Attempting CloudFront invalidation..."
    
    if !  aws sts get-caller-identity &>/dev/null; then
        log_warning "AWS credentials not configured. Skipping invalidation."
    else
        if aws cloudfront get-distribution --id "$CLOUDFRONT_DIST_ID" --region us-east-1 &>/dev/null 2>&1; then
            log_info "Creating invalidation for:  /$S3_PREFIX/*"
            
            INVAL_RESULT=$(aws cloudfront create-invalidation \
                --distribution-id "$CLOUDFRONT_DIST_ID" \
                --paths "/$S3_PREFIX/*" \
                --region us-east-1 \
                --output json 2>&1)
            
            if [ $? -eq 0 ]; then
                INVAL_ID=$(echo "$INVAL_RESULT" | grep -o '"Id": "[^"]*"' | head -1 | cut -d'"' -f4)
                if [[ -n "$INVAL_ID" ]]; then
                    log_success "CloudFront invalidated (ID: $INVAL_ID)"
                    log_info "Track:  aws cloudfront get-invalidation --id $INVAL_ID --distribution-id $CLOUDFRONT_DIST_ID --region us-east-1"
                else
                    log_success "CloudFront invalidation created"
                fi
            else
                log_warning "CloudFront invalidation failed (non-critical)"
                echo "$INVAL_RESULT" | grep -i "error\|denied\|invalid" | head -3 || true
                log_info "💡 Files uploaded to S3 successfully. CloudFront will update naturally within 24h."
                log_info "💡 Manual invalidation:  aws cloudfront create-invalidation --distribution-id $CLOUDFRONT_DIST_ID --paths '/$S3_PREFIX/*' --region us-east-1"
            fi
        else
            log_warning "CloudFront distribution $CLOUDFRONT_DIST_ID not accessible"
            log_info "Files uploaded to S3. CloudFront will update cache naturally."
        fi
    fi
    
    UPLOAD_END=$(date +%s)
    UPLOAD_DURATION=$((UPLOAD_END - UPLOAD_START))
    log_success "CDN operations complete in $(format_duration $UPLOAD_DURATION)"
    
    echo ""
else
    log_warning "Skipping CDN upload (OBF_ENV=$OBF_ENV, UPLOAD_TO_CDN=$UPLOAD_TO_CDN)"
    UPLOAD_DURATION=0
    echo ""
fi

# =============================================================================
# SWAP SETUP (EC2)
# =============================================================================

log_info "Checking swap on EC2..."

ssh -i "$EC2_KEY" "$EC2_USER_HOST" "
  if ! free | grep -q Swap; then
    echo 'Creating $SWAP_SIZE Swap...'
    sudo fallocate -l $SWAP_SIZE /swapfile
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
    sudo swapon /swapfile
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  else
    echo 'Swap already exists.'
  fi
" || echo "ℹ️  Skip swap setup (no SSH or already configured)."

# =============================================================================
# PRE-RSYNC:  FIX EC2 PERMISSIONS
# =============================================================================

echo "=========================================="
echo "🔧 PREPARING EC2 FOR SYNC"
echo "=========================================="

log_info "Checking deployment-directory access without changing runtime permissions..."
ssh -i "$EC2_KEY" -o BatchMode=yes -o StrictHostKeyChecking=yes "$EC2_USER_HOST" \
    'test -d /home/ubuntu/Payroll-NodeJs && test -w /home/ubuntu/Payroll-NodeJs'

log_success "EC2 ready for sync"
echo ""

# =============================================================================
# RSYNC TO EC2
# =============================================================================

RSYNC_START=$(date +%s)

echo "=========================================="
echo "📤 SYNCING TO EC2"
echo "=========================================="

log_info "Starting rsync..."

# Revalidate immediately before transfer as well; never create an empty policy.
deployment_rsync_pre_mutation_guard
rsync -az "${RSYNC_OPTIONS[@]}" \
    "$PROJECT_DIR/" "$EC2_USER_HOST:$REMOTE_DIR/" \
    || {
        log_error "RSYNC failed!"
        exit 1
    }

RSYNC_END=$(date +%s)
RSYNC_DURATION=$((RSYNC_END - RSYNC_START))

log_success "Files synced to EC2 in $(format_duration $RSYNC_DURATION)"
echo ""

# Remove test files left by older deployments, then enforce the deployed-tree contract.
log_info "Removing legacy application test files and verifying the deployed tree..."
ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" bash <<'TEST_JS_GUARD'
    set -euo pipefail

    APP_ROOT='/home/ubuntu/Payroll-NodeJs'
    GUARD="$APP_ROOT/scripts/deployment/test-js-artifact-guard.sh"
    if [[ ! -f "$GUARD" ]]; then
        echo "TEST JS DEPLOYMENT GUARD MISSING"
        exit 1
    fi

    bash "$GUARD" cleanup "$APP_ROOT"
    bash "$GUARD" verify "$APP_ROOT"
TEST_JS_GUARD
log_success "Remote application test-file count is zero"
echo ""

# =============================================================================
# POST-RSYNC: FIX PERMISSIONS
# =============================================================================

log_info "Verifying application access; rsync preserves source application modes..."
ssh -i "$EC2_KEY" -o BatchMode=yes -o StrictHostKeyChecking=yes "$EC2_USER_HOST" \
    'test -r /home/ubuntu/Payroll-NodeJs/app.js && test -r /home/ubuntu/Payroll-NodeJs/scripts/deployment/test-js-artifact-guard.sh'

log_success "Application access verified; runtime permissions preserved"
echo ""

# Re-check the effective remote runtime after rsync and before any PM2 reload.
remote_runtime_apply_disabled_guard

# =============================================================================
# REMOTE DEPLOYMENT
# =============================================================================

DEPLOY_START=$(date +%s)

echo "=========================================="
echo "🚀 EC2 DEPLOYMENT"
echo "=========================================="

log_info "Deploying on EC2..."

ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" bash <<'ENDSSH'
    set -euo pipefail
    
    cd ~/Payroll-NodeJs
    
    echo ""
    echo "=========================================="
    echo "📦 INSTALLING DEPENDENCIES"
    echo "=========================================="
    
    NODE24_BIN=/opt/node-v24.12.0/bin
    DEPENDENCY_ORIGINAL_PATH="$PATH"
    if [[ ! -x "$NODE24_BIN/node" || ! -x "$NODE24_BIN/npm" ]]; then
        echo "[EC2] NODE24_RUNTIME_GUARD_FAILED: missing runtime executables" >&2
        exit 1
    fi
    export PATH="$NODE24_BIN:$PATH"
    hash -r
    if [[ "$(command -v node)" != "$NODE24_BIN/node" \
        || "$(command -v npm)" != "$NODE24_BIN/npm" \
        || "$(node --version)" != "v24.12.0" \
        || "$(node -p 'process.versions.modules')" != "137" ]]; then
        echo "[EC2] NODE24_RUNTIME_GUARD_FAILED: runtime identity mismatch" >&2
        exit 1
    fi

    echo "[EC2] Configuring npm for network reliability..."
    "$NODE24_BIN/npm" config set fetch-retry-mintimeout 20000
    "$NODE24_BIN/npm" config set fetch-retry-maxtimeout 120000
    "$NODE24_BIN/npm" config set fetch-retries 5
    "$NODE24_BIN/npm" config set fetch-timeout 300000
    
    echo "[EC2] Cleaning npm cache..."
    "$NODE24_BIN/npm" cache clean --force
    
    echo "[EC2] Installing dependencies with retry logic..."
    MAX_ATTEMPTS=3
    ATTEMPT=1
    INSTALL_SUCCESS=false
    
    while [ $ATTEMPT -le $MAX_ATTEMPTS ]; do
        echo ""
        echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
        echo "[EC2] 📦 npm install - Attempt $ATTEMPT of $MAX_ATTEMPTS"
        echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
        
        if [ -f package-lock.json ]; then
            echo "[EC2] Using npm ci (clean install with retries)..."
            if "$NODE24_BIN/npm" ci --omit=dev --prefer-offline --no-audit 2>&1; then
                echo "[EC2] ✅ npm ci succeeded!"
                INSTALL_SUCCESS=true
                break
            fi
        else
            echo "[EC2] Using npm install..."
            if "$NODE24_BIN/npm" install --omit=dev --prefer-offline --no-audit 2>&1; then
                echo "[EC2] ✅ npm install succeeded!"
                INSTALL_SUCCESS=true
                break
            fi
        fi
        
        if [ $ATTEMPT -eq $MAX_ATTEMPTS ]; then
            echo ""
            echo "[EC2] ❌ All $MAX_ATTEMPTS npm install attempts failed!"
            echo "[EC2] ⚠️  Trying one last time with online registry..."
            
            if [ -f package-lock.json ]; then
                if "$NODE24_BIN/npm" ci --omit=dev --no-audit 2>&1; then
                    echo "[EC2] ✅ Online install succeeded!"
                    INSTALL_SUCCESS=true
                    break
                fi
            else
                if "$NODE24_BIN/npm" install --omit=dev --no-audit 2>&1; then
                    echo "[EC2] ✅ Online install succeeded!"
                    INSTALL_SUCCESS=true
                    break
                fi
            fi
            
            echo "[EC2] ❌ Final attempt failed. Deployment aborted."
            exit 1
        fi
        
        echo ""
        echo "[EC2] ⚠️  Attempt $ATTEMPT failed"
        echo "[EC2] 🔄 Retrying in 10 seconds..."
        sleep 10
        ATTEMPT=$((ATTEMPT + 1))
    done
    
    if [ "$INSTALL_SUCCESS" = true ]; then
        echo ""
        echo "[EC2] ✅ Dependencies installed successfully!"
        
        echo ""
        echo "[EC2] Verifying critical packages..."
        "$NODE24_BIN/npm" list cookie multer --depth=0 || true
    fi
    
    if ! "$NODE24_BIN/node" -e "require('libxmljs2')" >/dev/null 2>&1; then
        echo "[EC2] LIBXMLJS2_NODE24_GUARD_FAILED: deployment stopped before PM2 reload" >&2
        exit 1
    fi

    echo "[EC2] Verifying Employee_History_Repair_Audit release prerequisite..."
    if ! "$NODE24_BIN/node" scripts/checkEmployeeHistoryRepairAudit.js; then
        echo "[EC2] EMPLOYEE_HISTORY_REPAIR_AUDIT_PREFLIGHT_FAILED: run the explicit setup command, verify it, then retry deployment" >&2
        exit 1
    fi
    echo "[EC2] Running read-only Employee History population readiness gate..."
    if ! EMPLOYEE_HISTORY_READINESS_PRODUCTION_ACK=READ_ONLY \
        "$NODE24_BIN/node" scripts/checkEmployeeHistoryReadiness.js \
        --expected-database="${EMPLOYEE_HISTORY_EXPECTED_DATABASE:-}"; then
        echo "[EC2] EMPLOYEE_HISTORY_POPULATION_READINESS_FAILED: deployment stopped before PM2 reload" >&2
        exit 1
    fi
    export PATH="$DEPENDENCY_ORIGINAL_PATH"
    hash -r

    echo ""
    echo "=========================================="
    echo "🔄 RESTARTING APPLICATION"
    echo "=========================================="
    
    # ✅ Ensure custom logs path exists (PM2 uses these paths)
    echo "[EC2] Ensuring custom PM2 logs directory exists..."
    mkdir -p /home/ubuntu/Payroll-NodeJs/logs
    touch /home/ubuntu/Payroll-NodeJs/logs/pm2-out.log \
          /home/ubuntu/Payroll-NodeJs/logs/pm2-error.log

    # Preserve existing logs for diagnostics; deployment does not require clearing them.
    echo "[EC2] Reloading PM2..."
    if pm2 describe payroll > /dev/null 2>&1; then
      echo "[EC2] App exists - performing reload..."
      pm2 reload payroll --update-env
    else
      echo "[EC2] App not found - starting fresh..."
      pm2 start app.js --name payroll --update-env
    fi
    
    echo ""
    echo "[EC2] Waiting for application startup..."
    sleep 3
    
    echo ""
    echo "[EC2] Application status:"
    pm2 status payroll
    
    echo ""
    echo "[EC2] Last 20 log lines:"
    pm2 logs payroll --lines 20 --nostream || echo "[EC2] Could not fetch logs"
    
    echo ""
    echo "[EC2] ✅ Remote deployment commands completed!"
ENDSSH

# ============================================================================
# POST-DEPLOYMENT VERIFICATION (runs locally, NOT on EC2)
# ============================================================================

if [[ $?  -eq 0 ]]; then
    log_success "Remote commands executed successfully"
    
    echo ""
    log_info "Verifying application status from local machine..."
    
    # Check PM2 status (runs locally via SSH)
    APP_STATUS=$(ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" \
        "pm2 jlist 2>/dev/null | jq -r '.[] | select(.name==\"payroll\") | .pm2_env.status' 2>/dev/null || echo 'unknown'")
    
    if [[ "$APP_STATUS" == "online" ]]; then
        log_success "Application status: ONLINE ✅"
        
        # Check for CRITICAL errors only (not warnings)
        log_info "Checking for critical errors..."
        CRITICAL_ERRORS=$(ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" \
            "pm2 logs payroll --err --lines 50 --nostream 2>/dev/null | grep -iE 'error:|exception:|fatal:|crash' | wc -l" 2>/dev/null || echo "0")
        
        if [[ $CRITICAL_ERRORS -gt 0 ]]; then
            log_warning "Found $CRITICAL_ERRORS critical error(s):"
            echo ""
            ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" \
                "pm2 logs payroll --err --lines 10 --nostream 2>/dev/null | grep -iE 'error:|exception:|fatal:|crash'" || true
        else
            log_success "No critical errors found!  ✅"
        fi
        
        # Show last 5 lines of output for verification
        echo ""
        log_info "Last 5 lines of application output:"
        ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" \
            "pm2 logs payroll --out --lines 5 --nostream 2>/dev/null" || log_info "No output logs available"
    else
        log_error "Application status:  $APP_STATUS ❌"
        log_error "Fetching error logs..."
        echo ""
        ssh -i "$EC2_KEY" -o StrictHostKeyChecking=no "$EC2_USER_HOST" \
            "pm2 logs payroll --err --lines 30 --nostream 2>/dev/null" || log_error "Could not fetch error logs"
        exit 1
    fi
else
    log_error "Remote deployment failed!"
    exit 1
fi

DEPLOY_END=$(date +%s)
DEPLOY_DURATION=$((DEPLOY_END - DEPLOY_START))

log_success "EC2 deployment complete in $(format_duration $DEPLOY_DURATION)"
echo ""

# =============================================================================
# DNS AUTO-UPDATE (Ubuntu/Linux)
# =============================================================================

echo "=========================================="
echo "🌐 DNS AUTO-UPDATE"
echo "=========================================="

DNS_SCRIPT="$PROJECT_DIR/dns-update-ubuntu.sh"

if [[ -f "$DNS_SCRIPT" ]]; then
    log_info "Executing DNS Auto-Update (Bash)..."
    bash "$DNS_SCRIPT" || log_warning "DNS update failed (non-critical)"
else
    log_warning "DNS update script not found: $DNS_SCRIPT"
    log_info "💡 Create $DNS_SCRIPT to enable automatic DNS updates"
fi

echo ""

# =============================================================================
# SUMMARY
# =============================================================================

END_TIME=$(date +%s)
END_TIME_FORMATTED=$(date '+%Y-%m-%d %H:%M:%S')
TOTAL_DURATION=$((END_TIME - START_TIME))
TOTAL_DURATION_FORMATTED=$(format_duration $TOTAL_DURATION)

echo ""
echo "=========================================="
echo "🎉 DEPLOYMENT COMPLETE!"
echo "=========================================="
echo "Environment:     $OBF_ENV"
echo "Version:        $APP_VERSION"
echo "Phase:          $DEPLOYMENT_PHASE"
echo "OS:             Linux/Ubuntu"
echo ""
echo "📊 FILE STATISTICS:"
echo "  Expected:      $TOTAL_FILES_EXPECTED files"
echo "  Created:      $TOTAL_FILES_CREATED files"
echo "  Failed:       $TOTAL_FILES_FAILED files"
if [[ $TOTAL_FILES_EXPECTED -gt 0 ]]; then
    echo "  Success Rate: $(( TOTAL_FILES_CREATED * 100 / TOTAL_FILES_EXPECTED ))%"
fi

echo ""
echo "⏱️  TIMING:"
echo "  Started:       $START_TIME_FORMATTED"
echo "  Finished:     $END_TIME_FORMATTED"
echo "  Total:         $TOTAL_DURATION_FORMATTED"
echo ""
echo "📊 PHASE BREAKDOWN:"
echo "  Build Phase 1.1:  $(format_duration $PHASE1_DURATION)"
echo "  Build Phase 1.2:  $(format_duration $PHASE2_DURATION)"
echo "  Build Phase 1.3:  $(format_duration $PHASE3_DURATION)"
echo "  Build Phase 1.4:  $(format_duration $PHASE4_DURATION)"
echo "  Build Phase 1.5:  $(format_duration $PHASE5_DURATION)"
echo "  Build Phase 1.6:  $(format_duration $PHASE6_DURATION)"
echo "  Build Phase 1.7:  $(format_duration $PHASE7_DURATION)"
echo "  Build Phase 1.8:  $(format_duration $PHASE8_DURATION)"
echo "  Build Phase 1.9:  $(format_duration $PHASE9_DURATION)"
echo "  Total Build:       $(format_duration $BUILD_DURATION)"

if [[ "$UPLOAD_TO_CDN" == "true" && "$OBF_ENV" == "prod" ]]; then
    echo "  CDN Upload:       $(format_duration $UPLOAD_DURATION)"
fi
echo "  EC2 Sync:         $(format_duration $RSYNC_DURATION)"
echo "  EC2 Deployment:   $(format_duration $DEPLOY_DURATION)"
echo ""
echo "📦 OUTPUT:"
echo "  Build output:  $OUTPUT_DIR"
if [[ "$UPLOAD_TO_CDN" == "true" ]]; then
    echo "  S3 Bucket:    s3://$S3_BUCKET/$S3_PREFIX/"
    echo "  CDN URL:      $CDN_URL/$S3_PREFIX/"
fi
echo "  EC2 Status:   ✅ Running"
echo ""

if [[ $TOTAL_FILES_FAILED -gt 0 ]]; then
    echo -e "${YELLOW}⚠️  WARNING: $TOTAL_FILES_FAILED file(s) failed during build${NC}"
    echo "Review the output above for details."
    echo ""
fi

cleanup_deploy_build

FINAL_HEAD=$(git rev-parse HEAD)
FINAL_VERSION=$(node -p "require('./package.json').version")
FINAL_DIVERGENCE=$(git rev-list --left-right --count main...origin/main)
if [[ "$FINAL_HEAD" != "$INITIAL_HEAD" || "$FINAL_VERSION" != "$INITIAL_VERSION" || "$FINAL_DIVERGENCE" != $'0\t0' || -n "$(git status --porcelain)" ]]; then
    log_error "Final local Git invariants failed after deploy cleanup."
    exit 1
fi

echo "=========================================="
log_success "MERGED RELEASE DEPLOYED AND VERIFIED"
echo ""

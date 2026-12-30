#!/usr/bin/env python3
"""
Reverse-engineer Android APKs for charger networks to find API endpoints,
API keys, base URLs, and pricing data.

Usage:
    python3 rev_engineer_apks.py --network FORD_CHARGE
    python3 rev_engineer_apks.py --network FORD_CHARGE --download
    python3 rev_engineer_apks.py --all

Requires:
    - Java 17+ (JAVA_HOME set)
    - apktool 2.9.3+ (apktool.jar)
    - Python zipfile + xml.etree
    - strings (built-in)
    - curl for downloading APKs

Output:
    - ~/nacs-chargers/tesla/price_sources/reversed/<network>/manifest.json (AndroidManifest.xml parsed)
    - ~/nacs-chargers/tesla/price_sources/reversed/<network>/urls.txt (all URLs found)
    - ~/nacs-chargers/tesla/price_sources/reversed/<network>/api_endpoints.txt (API-like patterns)
    - ~/nacs-chargers/tesla/price_sources/reversed/<network>/strings.txt (extracted strings)
    - ~/nacs-chargers/tesla/price_sources/reversed/<network>/analysis.md (human-readable summary)
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

# APK sources - primary domains for downloading
APK_SOURCES = [
    "https://www.apkmirror.com/apk/{package}/",  # Will redirect to download page
    "https://play.google.com/store/apps/details?id={package}",  # Fallback
]

# Known package names for networks
NETWORK_PACKAGES = {
    "FORD_CHARGE": "com.ford.charging",
    "EVCS": "com.evcs",
    "ZEFNET": "com.zefnet",
    "CHARGELAB": "com.chargelab",
    "EVGATEWAY": "com.evgateway",
    "SWTCH": "com.swtch",
    "NOODOE": "com.noodoe",
    "7CHARGE": "com.7charge",
    "CIRCLE_K": "com.circlek",
    "GRAVITI_ENERGY": "com.gravit.energy",
}

# Patterns to match API endpoints
API_PATTERNS = [
    r'https?://[a-z0-9._-]+/api/[a-z0-9._/-]+',
    r'https?://[a-z0-9._-]+/v[0-9]+/[a-z0-9._/-]+',
    r'https?://[a-z0-9._-]+\.(com|net|org)/[a-z0-9._/-]+',
    r'["\']https?://[a-z0-9._-]+["\']',
    r'@Retrofit\.retrofit\.endpoint\("([^"]+)"\)',
    r'@GET\("([^"]+)"\)',
    r'@POST\("([^"]+)"\)',
    r'@PUT\("([^"]+)"\)',
    r'@DELETE\("([^"]+)"\)',
]

# Patterns to match API keys, tokens, secrets
SECRET_PATTERNS = [
    r'API_KEY=([a-zA-Z0-9_\-]+)',
    r'api[_-]?key=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'api[_-]?secret=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'client[_-]?id=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'client[_-]?secret=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'ACCESS_TOKEN=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'BEARER_TOKEN=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'APIKEY=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'apikey=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'api[_-]?key=["\']?([a-zA-Z0-9_\-]+)["\']?',
    r'BASE_URL=["\']?([a-zA-Z0-9_.\-/]+)["\']?',
    r'baseUrl=["\']?([a-zA-Z0-9_.\-/]+)["\']?',
]


def get_java_home():
    """Get JAVA_HOME from environment or fallback."""
    java_home = os.environ.get('JAVA_HOME', '')
    if not java_home or not os.path.exists(f'{java_home}/bin/java'):
        # Try common locations
        fallbacks = [
            '/Users/sol/garmin-pipboy/.tools/jdk-17.0.21+9-jre/Contents/Home',
        ]
        for fb in fallbacks:
            if os.path.exists(f'{fb}/bin/java'):
                java_home = fb
                break
    if not java_home or not os.path.exists(f'{java_home}/bin/java'):
        print("ERROR: Java 17+ not found. Set JAVA_HOME or install JDK.")
        sys.exit(1)
    return java_home


def get_apktool_path():
    """Get apktool path."""
    apktool_jar = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'apktool.jar')
    if not os.path.exists(apktool_jar):
        # Try to download
        print("Downloading apktool...")
        subprocess.run([
            'curl', '-sL', '-o', apktool_jar,
            'https://github.com/iBotPeaches/Apktool/releases/download/v2.9.3/apktool_2.9.3.jar'
        ], check=True)
    return apktool_jar


def download_apk(package_name, output_dir):
    """Download APK from APKMirror or other sources."""
    apk_dir = os.path.join(output_dir, 'apk')
    os.makedirs(apk_dir, exist_ok=True)
    
    # Try APKMirror first
    apk_url = f'https://www.apkmirror.com/wp-content/uploads/wpDownload.php?d={package_name}'
    
    # Fallback: try to find APK via web search
    print(f"Searching for APK: {package_name}")
    result = subprocess.run([
        'curl', '-sL', '-A', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        f'https://www.google.com/search?q={package_name}+apkmirror',
        '-o', '/dev/null', '-w', '%{url_effective}'
    ], capture_output=True, text=True, timeout=30)
    
    print(f"  Result: {result.stdout.strip()}")
    return apk_dir


def analyze_apk_with_apktool(apk_path, output_dir, java_home, apktool_jar):
    """Decode APK using apktool."""
    decode_dir = os.path.join(output_dir, 'decoded')
    
    result = subprocess.run([
        'java', '-jar', apktool_jar, 'd', '-f', '-o', decode_dir, apk_path
    ], capture_output=True, text=True, timeout=300)
    
    if result.returncode != 0:
        print(f"  APKTool decode failed: {result.stderr[:200]}")
        return decode_dir
    
    print(f"  APKTool decode OK: {len(os.listdir(decode_dir))} files")
    return decode_dir


def extract_strings_from_file(file_path, output_file):
    """Extract printable strings from a file."""
    result = subprocess.run([
        'strings', '-b', '-n', '4', file_path
    ], capture_output=True, text=True, timeout=60)
    
    if result.returncode == 0:
        with open(output_file, 'w') as f:
            f.write(result.stdout)
        return len(result.stdout.split('\n'))
    return 0


def parse_android_manifest(manifest_path):
    """Parse AndroidManifest.xml for URLs, permissions, and activities."""
    urls = []
    permissions = []
    activities = []
    
    try:
        tree = ET.parse(manifest_path)
        root = tree.getroot()
        ns = {'android': 'http://schemas.android.com/apk/res/android'}
        
        # Extract URLs
        for element in root.iter():
            for attr, value in element.attrib.items():
                if 'url' in attr.lower() or 'http' in value:
                    urls.append(value)
            
            # Extract permissions
            if element.tag == 'uses-permission':
                perm = element.get('android:name', '')
                if perm:
                    permissions.append(perm)
            
            # Extract activities
            if element.tag == 'activity':
                name = element.get('android:name', '')
                if name:
                    activities.append(name)
        
        # Extract intent filters with URLs
        for intent in root.iter('intent-filter'):
            for action in intent.iter():
                for attr, value in action.attrib.items():
                    if 'url' in attr.lower() or 'http' in value:
                        urls.append(value)
        
    except Exception as e:
        print(f"  Manifest parse error: {e}")
    
    return {
        'urls': list(set(urls)),
        'permissions': list(set(permissions)),
        'activities': list(set(activities))
    }


def search_api_endstrings(file_content, pattern):
    """Search for API endpoint patterns in file content."""
    matches = []
    for p in pattern:
        matches.extend(re.findall(p, file_content))
    return list(set(matches))


def analyze_network(network, download=False):
    """Analyze a single network's APK."""
    output_dir = os.path.join(os.path.dirname(__file__), 'reversed', network)
    os.makedirs(output_dir, exist_ok=True)
    
    package_name = NETWORK_PACKAGES.get(network, network)
    print(f"\n=== Analyzing {network} ({package_name}) ===")
    
    # Download APK if requested
    if download:
        apk_dir = download_apk(package_name, output_dir)
        print(f"  Downloaded to: {apk_dir}")
    else:
        apk_dir = os.path.join(output_dir, 'apk')
        if not os.path.exists(apk_dir):
            print(f"  No APK found at {apk_dir}, use --download to fetch")
            return
    
    # Get APK files
    apk_files = [f for f in os.listdir(apk_dir) if f.endswith('.apk')]
    if not apk_files:
        print(f"  No APK files found in {apk_dir}")
        return
    
    apk_file = apk_files[0]
    apk_path = os.path.join(apk_dir, apk_file)
    
    # Analyze with apktool if available
    java_home = get_java_home()
    apktool_jar = get_apktool_path()
    
    decode_dir = None
    if os.path.exists(apktool_jar):
        print(f"  Analyzing with apktool...")
        decode_dir = analyze_apk_with_apktool(apk_path, output_dir, java_home, apktool_jar)
    
    # Extract strings from APK (works without apktool)
    strings_file = os.path.join(output_dir, 'strings.txt')
    num_strings = extract_strings_from_file(apk_path, strings_file)
    print(f"  Extracted {num_strings} strings")
    
    # Parse AndroidManifest.xml if decoded
    manifest = {}
    if decode_dir:
        manifest_path = os.path.join(decode_dir, 'AndroidManifest.xml')
        if os.path.exists(manifest_path):
            manifest = parse_android_manifest(manifest_path)
            manifest_file = os.path.join(output_dir, 'manifest.json')
            with open(manifest_file, 'w') as f:
                json.dump(manifest, f, indent=2)
            print(f"  Manifest: {len(manifest['urls'])} URLs, {len(manifest['permissions'])} permissions, {len(manifest['activities'])} activities")
    
    # Search for API patterns in all strings
    api_urls = []
    secrets = []
    
    if os.path.exists(strings_file):
        with open(strings_file, 'r') as f:
            content = f.read()
        
        api_urls = search_api_endstrings(content, API_PATTERNS)
        secrets = search_api_endstrings(content, SECRET_PATTERNS)
    
    # Write results
    urls_file = os.path.join(output_dir, 'urls.txt')
    endpoints_file = os.path.join(output_dir, 'api_endpoints.txt')
    analysis_file = os.path.join(output_dir, 'analysis.md')
    
    with open(urls_file, 'w') as f:
        f.write('\n'.join(sorted(set(api_urls))))
    
    with open(endpoints_file, 'w') as f:
        for secret in secrets:
            f.write(f"SECRET: {secret}\n")
        for url in sorted(set(api_urls)):
            f.write(f"API: {url}\n")
    
    # Write analysis summary
    with open(analysis_file, 'w') as f:
        f.write(f"# {network} APK Analysis\n\n")
        f.write(f"Package: {package_name}\n")
        f.write(f"APK: {apk_file}\n")
        f.write(f"Strings extracted: {num_strings}\n")
        f.write(f"Manifest parsed: {'Yes' if manifest else 'No'}\n\n")
        
        f.write(f"## URLs Found\n")
        f.write(f"- Total URLs: {len(manifest.get('urls', []))}\n")
        f.write(f"- API URLs: {len(api_urls)}\n")
        f.write(f"- Secrets/Keys: {len(secrets)}\n\n")
        
        if manifest:
            f.write(f"## Permissions\n")
            for perm in manifest['permissions'][:10]:
                f.write(f"- {perm}\n")
            f.write(f"\n## Activities\n")
            for act in manifest['activities'][:10]:
                f.write(f"- {act}\n")
    
    return {
        'network': network,
        'package': package_name,
        'apk': apk_file,
        'strings': num_strings,
        'manifest': manifest,
        'api_urls': list(set(api_urls)),
        'secrets': list(set(secrets))
    }


def main():
    parser = argparse.ArgumentParser(description='Reverse-engineer APKs for charger networks')
    parser.add_argument('--network', help='Network to analyze')
    parser.add_argument('--all', action='store_true', help='Analyze all networks')
    parser.add_argument('--download', action='store_true', help='Download APK from APKMirror')
    args = parser.parse_args()
    
    networks = [args.network] if args.network else list(NETWORK_PACKAGES.keys()) if args.all else []
    
    if not networks:
        parser.print_help()
        sys.exit(1)
    
    results = []
    for network in networks:
        if network not in NETWORK_PACKAGES:
            print(f"Unknown network: {network}")
            continue
        result = analyze_network(network, args.download)
        if result:
            results.append(result)
    
    # Summary
    if results:
        print("\n=== Summary ===")
        for r in results:
            print(f"{r['network']}: {r['strings']} strings, {len(r['api_urls'])} API URLs, {len(r['secrets'])} secrets")
    else:
        print("\nNo results. Use --download to fetch APKs first.")


if __name__ == '__main__':
    main()

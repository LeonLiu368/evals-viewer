#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 1884.36,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "David",
      "Samuel",
      "Brian"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 116.0
  },
  "wic": {
    "eligible_members": [
      "David",
      "Samuel",
      "Brian"
    ],
    "unknown_members": []
  }
}
EOF

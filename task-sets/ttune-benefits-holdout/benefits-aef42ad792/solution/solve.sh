#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 8231.0,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Ricardo",
      "Diego",
      "Brian",
      "Marcus",
      "Tomas"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 1049.0
  },
  "wic": {
    "eligible_members": [
      "Tomas"
    ],
    "unknown_members": []
  }
}
EOF
